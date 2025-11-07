"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  Mic,
  Send,
  StopCircle,
  Copy,
  Edit,
  Download,
  Trash,
  Video,
  VideoOff,
} from "lucide-react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import rehypeHighlight from "rehype-highlight";
import { motion, AnimatePresence } from "framer-motion";
import { sendToAgent } from "@/app/api/auth/chatAgent";
import jsPDF from "jspdf";

/**
 * ChatPage.tsx
 *
 * - Full WebRTC signaling (offer/answer, ICE) via WebSocket to FastAPI /webrtc
 * - Local preview + remote preview
 * - Heartbeat + reconnect
 * - Text chat features (send, edit, export, speak)
 * - Console logging at each step for debugging
 *
 * IMPORTANT:
 * - Backend endpoint must be exactly: @app.websocket("/webrtc")
 * - If using ngrok, put your public ngrok hostname in the REMOTE_BACKEND constant
 */

/* ---------------------------
   Types
   --------------------------- */
type SpeechRecognition = any;
type SpeechRecognitionEvent = any;

interface Message {
  id: string;
  content: string;
  isUser: boolean;
  timestamp: string;
}

// ---------------------------
// Config - change the ngrok host here if needed
// ---------------------------
const REMOTE_BACKEND = "sabine-mustiest-scornedly.ngrok-free.dev"; // your public host

// fixed IDs
const MY_ID = "user_Muhammad_Javaid";
const TARGET_ID = "user_Amna";

// Build backend WS URL for THIS client (the server expects /webrtc/{user_id} for the connecting client)
const DEFAULT_HOST = "192.168.0.117:8009";

// Use a runtime public env var (Next/CRA: NEXT_PUBLIC_BACKEND_WS) if provided, otherwise default to local dev host
const WS_HOST =
  // @ts-ignore - process.env is replaced during build; prefer NEXT_PUBLIC_BACKEND_WS
  (typeof process !== "undefined" && process.env?.NEXT_PUBLIC_BACKEND_WS) ||
  // fallback to the remote ngrok host when not running locally:
  (window.location.hostname === "localhost" ? DEFAULT_HOST : REMOTE_BACKEND);

// Build the correct ws/wss URL and include the local client id (MY_ID)
const useSecure =
  WS_HOST.startsWith("https") ||
  WS_HOST.includes("ngrok") ||
  window.location.protocol === "https:";
const WS_SCHEME = useSecure ? "wss" : "ws";
const BACKEND_URL = `${WS_SCHEME}://${WS_HOST.replace(
  /^https?:\/\//,
  ""
).replace(/\/$/, "")}/webrtc/${MY_ID}`;
const LOCAL_WS = `ws://localhost:8009/webrtc/${MY_ID}`;
const REMOTE_WS = BACKEND_URL;

/* ---------------------------
   Helper utilities
   --------------------------- */
const nowISO = () => new Date().toISOString();

/* ---------------------------
   Component
   --------------------------- */
export default function ChatPage() {
  // -------------------------------
  // Chat state & UI state
  // -------------------------------
  const [input, setInput] = useState("");
  const [messages, setMessages] = useState<Message[]>([]);
  const [isTyping, setIsTyping] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [editingMessageId, setEditingMessageId] = useState<string | null>(null);
  const [isDark, setIsDark] = useState<boolean>(false);
  const [showVideo, setShowVideo] = useState<boolean>(false);

  // Refs for scrolling, speech, etc
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const recognitionRef = useRef<SpeechRecognition | null>(null);
  const speechUtteranceRef = useRef<SpeechSynthesisUtterance | null>(null);

  // -------------------------------
  // WebRTC + Signaling state & refs
  // -------------------------------
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const heartbeatRef = useRef<number | null>(null);
  const isStartingRef = useRef(false);

  // connection state for UI
  const [connected, setConnected] = useState(false);
  const [isStarting, setIsStarting] = useState(false);
  const [signalLog, setSignalLog] = useState<string[]>([]); // display minimal logs in UI
  const [reconnectAttempts, setReconnectAttempts] = useState(0);

  // Autoscroll messages
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, isTyping]);

  // dark mode effect
  useEffect(() => {
    if (isDark) document.documentElement.classList.add("dark");
    else document.documentElement.classList.remove("dark");
  }, [isDark]);

  /* ============================================================
     Logging helpers (both console + in-app small list)
     ============================================================ */
  const pushSignalLog = (line: string) => {
    console.log(line);
    setSignalLog((s) => [
      ...s.slice(-50),
      `${new Date().toLocaleTimeString()} - ${line}`,
    ]);
  };

  /* ============================================================
     Backend URL decision
     ============================================================ */
  const BACKEND_URL =
    process.env.NODE_ENV === "development" ? LOCAL_WS : REMOTE_WS;

  /* ============================================================
     WebRTC / Signaling Functions
     ============================================================ */

  // Cleanly stop everything
  const stopCall = () => {
    pushSignalLog("Stopping call & closing connections...");
    isStartingRef.current = false;
    setIsStarting(false);

    // stop local tracks
    const localStream = localVideoRef.current?.srcObject as MediaStream | null;
    if (localStream) {
      localStream.getTracks().forEach((t) => {
        try {
          t.stop();
        } catch {
          /* ignore */
        }
      });
    }
    if (localVideoRef.current) localVideoRef.current.srcObject = null;

    // stop remote tracks
    const remoteStream = remoteVideoRef.current
      ?.srcObject as MediaStream | null;
    if (remoteStream) {
      remoteStream.getTracks().forEach((t) => {
        try {
          t.stop();
        } catch {
          /* ignore */
        }
      });
    }
    if (remoteVideoRef.current) remoteVideoRef.current.srcObject = null;

    // close peer
    if (pcRef.current) {
      try {
        pcRef.current.close();
      } catch (e) {
        /* ignore */
      }
      pcRef.current = null;
    }

    // close websocket
    if (wsRef.current) {
      try {
        wsRef.current.close();
      } catch {
        /* ignore */
      }
      wsRef.current = null;
    }

    // clear heartbeat & reconnect
    if (heartbeatRef.current) window.clearInterval(heartbeatRef.current);
    if (reconnectTimerRef.current)
      window.clearTimeout(reconnectTimerRef.current);

    setConnected(false);
  };

  // reconnect with exponential backoff
  const scheduleReconnect = () => {
    const attempts = reconnectAttempts + 1;
    setReconnectAttempts(attempts);
    const backoff = Math.min(30000, 1000 * Math.pow(2, attempts)); // cap 30s
    pushSignalLog(
      `Scheduling reconnect in ${Math.round(
        backoff / 1000
      )}s (attempt ${attempts})`
    );
    reconnectTimerRef.current = window.setTimeout(() => {
      pushSignalLog("Attempting reconnect...");
      startCall(); // try to start again
    }, backoff);
  };

// ============================================================
// START CALL — SETUP PEER CONNECTION, MEDIA, SIGNALING
// ============================================================

const startCall = async () => {
  if (isStartingRef.current) {
    pushSignalLog("startCall already running, ignoring.");
    return;
  }

  isStartingRef.current = true;
  setIsStarting(true);
  pushSignalLog(`Connecting to ${BACKEND_URL} ...`);

  // Create new RTCPeerConnection
  const pc = new RTCPeerConnection({
    iceServers: [{ urls: "stun:stun.l.google.com:19302" }],
  });
  pcRef.current = pc;

  // Create DataChannel for text or custom messages
  let dataChannel: RTCDataChannel | null = null;
  dataChannel = pc.createDataChannel("chat");
  setupDataChannel(dataChannel);

  // Remote video stream
  const remoteStream = new MediaStream();
  if (remoteVideoRef.current) remoteVideoRef.current.srcObject = remoteStream;

  // Handle incoming remote tracks
  pc.ontrack = (event) => {
    pushSignalLog(`ontrack: received ${event.track.kind}`);
    const [stream] = event.streams;
    if (stream) {
      stream.getTracks().forEach((t) => remoteStream.addTrack(t));
    } else {
      remoteStream.addTrack(event.track);
    }
  };

  // Monitor connection state
  pc.onconnectionstatechange = () => {
    const state = pc.connectionState;
    pushSignalLog(`PeerConnection state: ${state}`);
    setConnected(state === "connected");
  };

  // Send ICE candidates to backend
  pc.onicecandidate = (ev) => {
    const candidate = ev.candidate;
    if (candidate && wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(
        JSON.stringify({
          type: "candidate",
          candidate,
          target_id: TARGET_ID,
        })
      );
      pushSignalLog("Sent ICE candidate to backend");
    }
  };

  // Acquire and attach camera + microphone
let localStream: MediaStream;

try {
  const stream = await navigator.mediaDevices.getUserMedia({
    video: true,
    audio: {
      echoCancellation: true,
      noiseSuppression: true,
    },
  });

  localStream = stream;

  // Attach to local video preview
  if (localVideoRef.current) {
    localVideoRef.current.srcObject = localStream;
  }

  // Add all tracks to PeerConnection
  localStream.getTracks().forEach((track) => pc.addTrack(track, localStream));
  pushSignalLog("Local webcam and microphone added to connection");
} catch (err) {
  console.error("Camera/mic access error:", err);
  pushSignalLog("ERROR: Unable to access camera/mic — permission denied?");
  isStartingRef.current = false;
  setIsStarting(false);
  return;
}


  // ==============================
  // SIGNALING (WebSocket)
  // ==============================
  try {
    const ws = new WebSocket(BACKEND_URL);
    wsRef.current = ws;

    ws.onopen = async () => {
      pushSignalLog("WebSocket connected to backend (signaling)");

      ws.send(JSON.stringify({ type: "register", user_id: MY_ID }));

      // Heartbeat
      heartbeatRef.current = window.setInterval(() => {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: "ping" }));
          pushSignalLog("Sent ping to backend");
        }
      }, 15000);

      // Create SDP offer
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);

      ws.send(
        JSON.stringify({
          type: "offer",
          sdp: offer.sdp,
          target_id: TARGET_ID,
        })
      );
      pushSignalLog("Offer sent to backend (for forwarding)");
    };

    ws.onmessage = async (ev) => {
      try {
        const data = JSON.parse(ev.data);
        pushSignalLog(`WS message: ${JSON.stringify(data).slice(0, 300)}`);

        if (data?.type === "pong") {
          pushSignalLog("Received pong from server");
          return;
        }

        if (data?.type === "answer" && data.sdp) {
          pushSignalLog("Received SDP answer — applying remote description");
          await pc.setRemoteDescription({ type: "answer", sdp: data.sdp });
          setIsStarting(false);
          isStartingRef.current = false;
          return;
        }

        if (data?.type === "candidate" && data?.candidate) {
          try {
            await pc.addIceCandidate(data.candidate);
            pushSignalLog("Added remote ICE candidate");
          } catch (e) {
            console.warn("Failed to add remote ICE candidate", e);
          }
          return;
        }

        if (data?.type === "ai_message" && typeof data?.text === "string") {
          const botMsg: Message = {
            id: crypto.randomUUID(),
            content: data.text,
            isUser: false,
            timestamp: nowISO(),
          };
          setMessages((prev) => [...prev, botMsg]);
          pushSignalLog("AI message appended to conversation");
          return;
        }
      } catch (err) {
        console.error("Failed to parse WS message", err);
        pushSignalLog("Error parsing WS message");
      }
    };

    ws.onerror = (err) => {
      console.error("WebSocket error", err);
      pushSignalLog("WebSocket error occurred");
    };

    ws.onclose = () => {
      pushSignalLog("WebSocket closed by server");
      setConnected(false);
      if (pcRef.current) {
        try {
          pcRef.current.close();
        } catch {}
        pcRef.current = null;
      }
      scheduleReconnect();
    };
  } catch (err) {
    console.error("Failed to create WebSocket", err);
    pushSignalLog("Failed to open signaling WebSocket");
    isStartingRef.current = false;
    setIsStarting(false);
    scheduleReconnect();
  }

  // ==============================
  // HELPER FUNCTIONS
  // ==============================

  // Setup data channel events
  function setupDataChannel(channel: RTCDataChannel) {
    channel.onopen = () => pushSignalLog("Data channel open ✅");
    channel.onclose = () => pushSignalLog("Data channel closed ❌");
    channel.onerror = (e) => pushSignalLog(`Data channel error: ${e}`);
    channel.onmessage = (event) => handlePeerMessage(event.data);
  }

  // Handle incoming peer data messages
  function handlePeerMessage(message: string) {
    pushSignalLog(`📩 Peer message received: ${message}`);
    const newMsg: Message = {
      id: crypto.randomUUID(),
      content: message,
      isUser: false,
      timestamp: nowISO(),
    };
    setMessages((prev) => [...prev, newMsg]);
  }

  // Send message to peer via data channel
  function sendPeerMessage(msg: string | object) {
    if (!dataChannel || dataChannel.readyState !== "open") {
      pushSignalLog("⚠️ Data channel not ready yet");
      return;
    }

    const messageToSend =
      typeof msg === "string" ? msg : JSON.stringify(msg);

    dataChannel.send(messageToSend);
    pushSignalLog(`📤 Sent peer message: ${messageToSend}`);
  }

  // Example messages (you can remove or trigger manually)
  sendPeerMessage("Hi from Ali 👋");
  sendPeerMessage({ type: "custom_event", value: 42 });
};

  /* ============================================================
     Stop & Toggle Video
     ============================================================ */
  const toggleVideo = () => setShowVideo((s) => !s);

  /* ============================================================
     Text Chat functions (editing, send, export...) - kept from your original
     ============================================================ */
  const handleEditCancel = () => {
    setEditingMessageId(null);
    setInput("");
  };

  const handleEditClick = (msg: Message) => {
    setInput(msg.content);
    setEditingMessageId(msg.id);
    setTimeout(() => {
      const el = document.querySelector<HTMLInputElement>("input[type='text']");
      el?.focus();
      el?.select();
    }, 50);
  };

  const handleDeleteMessage = (id: string) => {
    setMessages((prev) => prev.filter((m) => m.id !== id));
  };

  const handleClearChat = () => {
    if (confirm("Are you sure you want to clear the chat?")) setMessages([]);
  };

  const exportAsMarkdown = () => {
    const md = messages
      .map((msg) => `${msg.isUser ? "**User:**" : "**AI:**"}\n${msg.content}`)
      .join("\n\n---\n\n");
    const blob = new Blob([md], { type: "text/markdown" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "chat-history.md";
    a.click();
    URL.revokeObjectURL(url);
  };

  const exportAsPDF = () => {
    const doc = new jsPDF();
    let y = 10;
    messages.forEach((msg, index) => {
      const role = msg.isUser ? "User" : "AI";
      const lines = doc.splitTextToSize(`${role}: ${msg.content}`, 180);
      doc.text(lines, 10, y);
      y += lines.length * 10 + 10;
      if (y > 280 && index !== messages.length - 1) {
        doc.addPage();
        y = 10;
      }
    });
    doc.save("chat-history.pdf");
  };

  const handleCopy = (text: string) => {
    navigator.clipboard
      .writeText(text)
      .then(() => alert("Copied!"))
      .catch(() => alert("Could not copy to clipboard"));
  };

  const handleDownload = (text: string) => {
    const blob = new Blob([text], { type: "text/plain" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "chat-output.txt";
    a.click();
    URL.revokeObjectURL(url);
  };

  /* ============================================================
     Speech (TTS play) - using browser Web Speech API
     ============================================================ */
  const speak = (text: string) => {
    if (!text) return;
    const synth = window.speechSynthesis;
    try {
      synth.cancel();
      const utter = new SpeechSynthesisUtterance(text);
      utter.onstart = () => setIsSpeaking(true);
      utter.onend = () => setIsSpeaking(false);
      utter.onerror = () => setIsSpeaking(false);
      synth.speak(utter);
      speechUtteranceRef.current = utter;
    } catch (e) {
      console.warn("Speech synthesis failed", e);
      setIsSpeaking(false);
    }
  };

  const stopSpeaking = () => {
    try {
      window.speechSynthesis.cancel();
    } catch {
      /* ignore */
    }
    speechUtteranceRef.current = null;
    setIsSpeaking(false);
  };

  /* ============================================================
     Speech Recognition (STT) - browser
     ============================================================ */
  const startVoice = () => {
    const SpeechRecognitionCtor =
      (window as any).SpeechRecognition ||
      (window as any).webkitSpeechRecognition;
    if (!SpeechRecognitionCtor) {
      alert("Speech recognition is not supported in this browser.");
      return;
    }
    try {
      const recognition = new SpeechRecognitionCtor();
      recognition.lang = "en-US";
      recognition.interimResults = false;
      recognition.continuous = false;
      recognition.onresult = (e: SpeechRecognitionEvent) => {
        const transcript = e.results?.[0]?.[0]?.transcript;
        if (transcript) setInput(transcript);
      };
      recognition.onerror = (e: any) =>
        console.error("Speech recognition error", e);
      recognition.onend = () => setIsRecording(false);
      recognition.start();
      recognitionRef.current = recognition;
      setIsRecording(true);
    } catch (err) {
      console.error("Failed to start speech recognition", err);
      setIsRecording(false);
    }
  };

  const stopVoice = () => {
    try {
      recognitionRef.current?.stop();
    } catch {
      /* ignore */
    }
    setIsRecording(false);
  };

  /* ============================================================
     handleSend - editing & normal flow integrated with sendToAgent
     ============================================================ */
  const handleSend = async () => {
    if (!input.trim()) return;

    // Editing flow
    if (editingMessageId) {
      const updatedMessages = messages.map((msg) =>
        msg.id === editingMessageId
          ? { ...msg, content: input, timestamp: nowISO() }
          : msg
      );
      const editedIndex = updatedMessages.findIndex(
        (m) => m.id === editingMessageId
      );
      const nextBotIndex = editedIndex + 1;
      const hasOldBotReply =
        nextBotIndex < updatedMessages.length &&
        !updatedMessages[nextBotIndex].isUser;
      const cleanedMessages = hasOldBotReply
        ? updatedMessages.filter((_, i) => i !== nextBotIndex)
        : updatedMessages;
      setMessages(cleanedMessages);
      setEditingMessageId(null);
      setInput("");
      setIsTyping(true);

      const insertIndex = hasOldBotReply ? nextBotIndex : editedIndex + 1;

      try {
        const res = await sendToAgent(input);
        const newBotMsg: Message = {
          id: crypto.randomUUID(),
          content: res,
          isUser: false,
          timestamp: nowISO(),
        };
        const newMessages = [
          ...cleanedMessages.slice(0, insertIndex),
          newBotMsg,
          ...cleanedMessages.slice(insertIndex),
        ];
        setMessages(newMessages);
        speak(res);
      } catch (err) {
        console.error("Failed to fetch AI reply on edit:", err);
        const errMsg: Message = {
          id: crypto.randomUUID(),
          content: "Error: Failed to get AI response. Please try again.",
          isUser: false,
          timestamp: nowISO(),
        };
        const newMessages = [
          ...cleanedMessages.slice(0, insertIndex),
          errMsg,
          ...cleanedMessages.slice(insertIndex),
        ];
        setMessages(newMessages);
      } finally {
        setIsTyping(false);
      }
      return;
    }

    // Normal send flow
    const userMsg: Message = {
      id: crypto.randomUUID(),
      content: input,
      isUser: true,
      timestamp: nowISO(),
    };
    setMessages((prev) => [...prev, userMsg]);
    setInput("");
    setIsTyping(true);

    try {
      // use existing sendToAgent helper (your API handler)
      const res = await sendToAgent(userMsg.content);
      const botMsg: Message = {
        id: crypto.randomUUID(),
        content: res,
        isUser: false,
        timestamp: nowISO(),
      };
      setMessages((prev) => [...prev, botMsg]);

      // optionally, if you want to send text via signaling websocket to the server:
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        wsRef.current.send(
          JSON.stringify({ type: "user_text", text: userMsg.content })
        );
      }

      speak(res);
    } catch (err) {
      console.error("Failed to fetch AI reply:", err);
      const errMsg: Message = {
        id: crypto.randomUUID(),
        content: "Error: Failed to get AI response. Please try again.",
        isUser: false,
        timestamp: nowISO(),
      };
      setMessages((prev) => [...prev, errMsg]);
    } finally {
      setIsTyping(false);
    }
  };

  /* ============================================================
     Auto connect on mount, cleanup on unmount
     ============================================================ */
  useEffect(() => {
    startCall();

    return () => {
      stopCall();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* ============================================================
     Simple UI
     ============================================================ */
  return (
    <div className="min-h-screen flex flex-col bg-gradient-to-br from-gray-100 to-gray-300 dark:from-gray-900 dark:to-gray-800">
      <header className="flex flex-wrap items-center justify-between gap-2 p-4 border-b bg-white dark:bg-gray-900 shadow flex-shrink-0 w-full">
        <div className="flex flex-col sm:flex-row sm:items-center">
          <h1 className="text-lg sm:text-2xl font-bold">
            💬 AI Chat Assistant
          </h1>
          <p className="text-xs sm:text-sm text-gray-500 sm:ml-2">
            Powered by Google Gemini (via your FastAPI)
          </p>
        </div>

        <div className="flex items-center gap-3">
          <button
            onClick={() => setShowVideo((s) => !s)}
            className="text-gray-500 dark:text-gray-300 text-sm whitespace-nowrap flex items-center gap-2"
          >
            {showVideo ? (
              <>
                <VideoOff className="w-4 h-4" /> Close Video
              </>
            ) : (
              <>
                <Video className="w-4 h-4" /> Open Video
              </>
            )}
          </button>

          <button
            onClick={() => setIsDark(!isDark)}
            className="text-gray-500 dark:text-gray-300 text-sm whitespace-nowrap"
          >
            {isDark ? "☀️ Light Mode" : "🌙 Dark Mode"}
          </button>
        </div>
      </header>

      <main className="flex-1 overflow-y-auto p-2 sm:p-4 space-y-4 max-w-3xl w-full mx-auto">
        {showVideo && (
          <div className="mb-4">
            <div className="w-full bg-white dark:bg-gray-800 p-3 rounded-xl shadow">
              <div className="flex items-center justify-between mb-3">
                <h3 className="font-medium">🎥 Gemini Video Chat</h3>
                <div className="flex items-center gap-2">
                  {connected ? (
                    <button
                      onClick={stopCall}
                      className="text-sm px-3 py-1 rounded bg-red-500 text-white"
                    >
                      Disconnect
                    </button>
                  ) : (
                    <button
                      onClick={startCall}
                      disabled={isStarting}
                      className={`text-sm px-3 py-1 rounded text-white ${
                        isStarting
                          ? "bg-gray-400"
                          : "bg-blue-600 hover:bg-blue-700"
                      }`}
                    >
                      {isStarting ? "Starting..." : "Start Video Call"}
                    </button>
                  )}
                </div>
              </div>

              <div className="flex gap-3">
                <video
                  ref={localVideoRef}
                  autoPlay
                  muted
                  playsInline
                  className="w-40 h-32 bg-black rounded"
                />
                <video
                  ref={remoteVideoRef}
                  autoPlay
                  playsInline
                  className="w-40 h-32 bg-black rounded"
                />
              </div>

              <div className="mt-3 text-xs text-gray-500">
                <div>Signaling: {BACKEND_URL}</div>
                <div>Connected: {connected ? "✅" : "❌"}</div>
                <div>Reconnect attempts: {reconnectAttempts}</div>
              </div>

              <div className="mt-3 p-2 bg-gray-50 dark:bg-gray-700 rounded h-28 overflow-y-auto text-sm">
                {signalLog.map((s, i) => (
                  <div key={i} className="text-xs">
                    {s}
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        <AnimatePresence initial={false}>
          {messages.map((msg) => (
            <motion.div
              key={msg.id}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.3 }}
              className={`flex gap-2 items-start ${
                msg.isUser ? "justify-end" : "justify-start"
              }`}
            >
              <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-full bg-gray-200 dark:bg-gray-700 flex items-center justify-center text-xs sm:text-base">
                {msg.isUser ? "👤" : "🤖"}
              </div>

              <div
                className={`relative max-w-[85%] sm:max-w-[80%] md:max-w-[70%] p-2 sm:p-3 rounded-xl shadow text-sm whitespace-pre-wrap break-words ${
                  msg.isUser
                    ? "bg-blue-500 text-white"
                    : "bg-white dark:bg-gray-700 text-gray-800 dark:text-gray-100"
                }`}
              >
                <div className="prose dark:prose-invert prose-sm max-w-none">
                  <ReactMarkdown
                    remarkPlugins={[remarkGfm]}
                    rehypePlugins={[rehypeHighlight]}
                  >
                    {msg.content}
                  </ReactMarkdown>
                </div>

                <div className="flex justify-end gap-2 mt-2 text-xs">
                  <button onClick={() => handleCopy(msg.content)} title="Copy">
                    <Copy className="w-4 h-4" />
                  </button>

                  {!msg.isUser && (
                    <>
                      <button
                        onClick={() => handleDownload(msg.content)}
                        title="Download"
                      >
                        <Download className="w-4 h-4" />
                      </button>
                      <button
                        onClick={() => handleDeleteMessage(msg.id)}
                        title="Delete"
                      >
                        <Trash className="w-4 h-4 text-red-500" />
                      </button>
                    </>
                  )}

                  {msg.isUser && (
                    <>
                      <button onClick={() => handleEditClick(msg)} title="Edit">
                        <Edit className="w-4 h-4" />
                      </button>
                      <button
                        onClick={() => handleDeleteMessage(msg.id)}
                        title="Delete"
                      >
                        <Trash className="w-4 h-4 text-red-500" />
                      </button>
                    </>
                  )}
                </div>

                <div className="text-right text-gray-400 text-[10px] mt-1">
                  {new Date(msg.timestamp).toLocaleTimeString()}
                </div>
              </div>
            </motion.div>
          ))}

          {isTyping && (
            <motion.div
              key="typing"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              className="text-gray-400 italic flex items-center gap-2"
            >
              <span>🤖</span>
              <span>Typing...</span>
            </motion.div>
          )}
        </AnimatePresence>

        <div ref={messagesEndRef} />
      </main>

      <footer className="w-full max-w-3xl mx-auto px-2 sm:px-4 py-3 flex flex-col gap-2 border-t border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 flex-shrink-0">
        {editingMessageId && (
          <div className="flex items-center justify-between gap-2">
            <p className="text-sm text-blue-600">Editing your message...</p>
            <div className="flex gap-2">
              <button
                onClick={handleEditCancel}
                className="text-sm text-gray-600 hover:underline"
              >
                Cancel Edit
              </button>
            </div>
          </div>
        )}

        <div className="flex flex-wrap gap-2 justify-end text-sm text-blue-600">
          <button onClick={exportAsMarkdown} className="hover:underline">
            ⬇️ Export Markdown
          </button>
          <button onClick={exportAsPDF} className="hover:underline">
            📄 Export PDF
          </button>
          <button
            onClick={handleClearChat}
            className="text-red-500 hover:underline"
          >
            🗑️ Clear Chat
          </button>
        </div>

        <div className="flex gap-2 items-center">
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                handleSend();
              }
              if (e.key === "Escape") {
                handleEditCancel();
              }
            }}
            placeholder="Type your message..."
            className="flex-1 px-3 py-2 rounded-xl border border-gray-300 dark:border-gray-600 focus:outline-none focus:ring-2 focus:ring-blue-400 dark:bg-gray-800 dark:text-white text-sm"
          />

          <button
            onClick={handleSend}
            className="p-2 rounded-full bg-blue-500 hover:bg-blue-600 text-white shadow-md"
            title="Send"
          >
            <Send className="h-5 w-5" />
          </button>

          <button
            onClick={isRecording ? stopVoice : startVoice}
            className={`p-2 rounded-full ${
              isRecording ? "bg-red-500" : "bg-green-500"
            } text-white shadow-md`}
            title={isRecording ? "Stop Recording" : "Start Recording"}
          >
            {isRecording ? (
              <StopCircle className="h-5 w-5" />
            ) : (
              <Mic className="h-5 w-5" />
            )}
          </button>

          {isSpeaking && (
            <button
              onClick={stopSpeaking}
              className="p-2 rounded-full bg-yellow-500 hover:bg-yellow-600 text-white shadow-md"
              title="Stop Voice Output"
            >
              <StopCircle className="h-5 w-5" />
            </button>
          )}
        </div>
      </footer>
    </div>
  );
}
