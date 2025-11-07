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

/* ---------------------------
   Defaults & runtime config
   --------------------------- */
const REMOTE_BACKEND = "sabine-mustiest-scornedly.ngrok-free.dev";
const DEFAULT_HOST = "192.168.0.117:8009";

/* ---------------------------
   Helper utilities
   --------------------------- */
const nowISO = () => new Date().toISOString();

/* ---------------------------
   Component
   --------------------------- */
export default function ChatPage() {
  // Chat state
  const [input, setInput] = useState("");
  const [messages, setMessages] = useState<Message[]>([]);
  const [isTyping, setIsTyping] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [editingMessageId, setEditingMessageId] = useState<string | null>(null);
  const [isDark, setIsDark] = useState<boolean>(false);
  const [showVideo, setShowVideo] = useState<boolean>(false);


  
  // IDs (can be changed via URL or UI)
  const getUrlParam = (k: string) => {
    if (typeof window === "undefined") return null;
    try {
      const u = new URL(window.location.href);
      return u.searchParams.get(k);
    } catch {
      return null;
    }
  };

  const [MY_ID, setMY_ID] = useState<string>(
    getUrlParam("user") || "user_Muhammad_Javaid"
  );
  const [TARGET_ID, setTARGET_ID] = useState<string>(
    getUrlParam("target") || "user_Amna"
  );

  // Refs
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const recognitionRef = useRef<SpeechRecognition | null>(null);
  const speechUtteranceRef = useRef<SpeechSynthesisUtterance | null>(null);

  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const heartbeatRef = useRef<number | null>(null);
  const isStartingRef = useRef(false);
  const offerRetryRef = useRef<number | null>(null); // interval id for offer retries
  const offerPendingRef = useRef(false); // true while waiting for an answer

  // UI state
  const [connected, setConnected] = useState(false);
  const [isStarting, setIsStarting] = useState(false);
  const [signalLog, setSignalLog] = useState<string[]>([]);
  const [reconnectAttempts, setReconnectAttempts] = useState(0);
  const [peerMaybeOnline, setPeerMaybeOnline] = useState<boolean | null>(null); // null = unknown

  

  // Compute backend url dynamically (supports localhost, LAN or ngrok)
  const getBackendUrl = () => {
    if (typeof window === "undefined") {
      return `ws://${DEFAULT_HOST}/webrtc/${MY_ID}`;
    }
    const envHost = (process.env as any)?.NEXT_PUBLIC_BACKEND_WS || null;
    const host = envHost
      ? envHost
      : window.location.hostname === "localhost"
      ? DEFAULT_HOST
      : REMOTE_BACKEND;
    const useSecure =
      host.startsWith("https") || host.includes("ngrok") || window.location.protocol === "https:";
    const scheme = useSecure ? "wss" : "ws";
    return `${scheme}://${host.replace(/^https?:\/\//, "").replace(/\/$/, "")}/webrtc/${MY_ID}`;
  };

  const BACKEND_URL = getBackendUrl();

  // Autoscroll
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, isTyping]);

  // Dark mode
  useEffect(() => {
    if (isDark) document.documentElement.classList.add("dark");
    else document.documentElement.classList.remove("dark");
  }, [isDark]);

  // Logging helper
  const pushSignalLog = (line: string) => {
    console.log(line);
    setSignalLog((s) => [...s.slice(-60), `${new Date().toLocaleTimeString()} - ${line}`]);
  };

  // Stop everything cleanly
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
    const remoteStream = remoteVideoRef.current?.srcObject as MediaStream | null;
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

    // clear heartbeat & reconnect & offer retries
    if (heartbeatRef.current) window.clearInterval(heartbeatRef.current);
    if (reconnectTimerRef.current) window.clearTimeout(reconnectTimerRef.current);
    if (offerRetryRef.current) {
      window.clearInterval(offerRetryRef.current);
      offerRetryRef.current = null;
      offerPendingRef.current = false;
    }

    setConnected(false);
    setPeerMaybeOnline(null);
  };

  // Reconnect backoff
  const scheduleReconnect = () => {
    const attempts = reconnectAttempts + 1;
    setReconnectAttempts(attempts);
    const backoff = Math.min(30000, 1000 * Math.pow(2, attempts)); // cap 30s
    pushSignalLog(`Scheduling reconnect in ${Math.round(backoff / 1000)}s (attempt ${attempts})`);
    reconnectTimerRef.current = window.setTimeout(() => {
      pushSignalLog("Attempting reconnect...");
      startCall();
    }, backoff);
  };

  // Start call: create pc, media, signaling
  const startCall = async () => {
    if (isStartingRef.current) {
      pushSignalLog("startCall already running, ignoring.");
      return;
    }

    isStartingRef.current = true;
    setIsStarting(true);
    pushSignalLog(`Connecting to ${BACKEND_URL} ...`);

    // Peer connection
    const pc = new RTCPeerConnection({
      iceServers: [{ urls: "stun:stun.l.google.com:19302" }],
    });
    pcRef.current = pc;

    // Data channel (keeps parity with your code)
    let dataChannel: RTCDataChannel | null = null;
    dataChannel = pc.createDataChannel("chat");
    setupDataChannel(dataChannel);

    function setupDataChannel(channel: RTCDataChannel) {
      channel.onopen = () => {
        pushSignalLog("Data channel open ✅");
      };
      channel.onclose = () => pushSignalLog("Data channel closed ❌");
      channel.onerror = (e) => pushSignalLog(`Data channel error: ${String(e)}`);
      channel.onmessage = (event) => handlePeerMessage(event.data);
    }

    function handlePeerMessage(message: string) {
      pushSignalLog(`📩 Peer message received: ${message}`);
      const newMsg: Message = { id: crypto.randomUUID(), content: message, isUser: false, timestamp: nowISO() };
      setMessages((prev) => [...prev, newMsg]);
    }

    // Remote stream mount
    const remoteStream = new MediaStream();
    if (remoteVideoRef.current) remoteVideoRef.current.srcObject = remoteStream;

    pc.ontrack = (event) => {
      pushSignalLog(`ontrack: received ${event.track.kind}`);
      const [stream] = event.streams;
      if (stream) {
        stream.getTracks().forEach((t) => remoteStream.addTrack(t));
      } else {
        remoteStream.addTrack(event.track);
      }
    };

    pc.onconnectionstatechange = () => {
      const state = pc.connectionState;
      pushSignalLog(`PeerConnection state: ${state}`);
      setConnected(state === "connected");
      if (state === "connected") {
        // success -> cancel offer retries
        if (offerRetryRef.current) {
          window.clearInterval(offerRetryRef.current);
          offerRetryRef.current = null;
          offerPendingRef.current = false;
          pushSignalLog("Offer retry canceled (peer connected).");
        }
        setPeerMaybeOnline(true);
      } else if (state === "failed" || state === "disconnected") {
        setPeerMaybeOnline(false);
      }
    };

    pc.onicecandidate = (ev) => {
      const candidate = ev.candidate;
      if (candidate && wsRef.current?.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: "candidate", candidate, target_id: TARGET_ID }));
        pushSignalLog("Sent ICE candidate to backend");
      }
    };

    // Get local media
    let localStream: MediaStream;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: { echoCancellation: true, noiseSuppression: true } });
      localStream = stream;
      if (localVideoRef.current) localVideoRef.current.srcObject = localStream;
      localStream.getTracks().forEach((track) => pc.addTrack(track, localStream));
      pushSignalLog("Local webcam and microphone added to connection");
    } catch (err) {
      console.error("Camera/mic access error:", err);
      pushSignalLog("ERROR: Unable to access camera/mic — permission denied?");
      isStartingRef.current = false;
      setIsStarting(false);
      return;
    }

    // Signaling websocket
    try {
      const url = (() => {
        // Recompute backend URL in case MY_ID changed after mount
        const envHost = (process.env as any)?.NEXT_PUBLIC_BACKEND_WS || null;
        const host = envHost
          ? envHost
          : window.location.hostname === "localhost"
          ? DEFAULT_HOST
          : REMOTE_BACKEND;
        const useSecure = host.startsWith("https") || host.includes("ngrok") || window.location.protocol === "https:";
        const scheme = useSecure ? "wss" : "ws";
        return `${scheme}://${host.replace(/^https?:\/\//, "").replace(/\/$/, "")}/webrtc/${MY_ID}`;
      })();

      const ws = new WebSocket(url);
      wsRef.current = ws;

      ws.onopen = async () => {
        pushSignalLog("WebSocket connected to backend (signaling)");
        // register alias
        ws.send(JSON.stringify({ type: "register", user_id: MY_ID }));

        // heartbeat
        heartbeatRef.current = window.setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: "ping" }));
            pushSignalLog("Sent ping to backend");
          }
        }, 15000);

        // Send initial offer after short delay (allow target to register)
        setTimeout(async () => {
          try {
            const offer = await pc.createOffer();
            await pc.setLocalDescription(offer);
            ws.send(JSON.stringify({ type: "offer", sdp: offer.sdp, target_id: TARGET_ID }));
            pushSignalLog("Offer sent to backend (for forwarding)");
            offerPendingRef.current = true;

            // Start periodic offer retry until we get an answer or peer connects
            if (!offerRetryRef.current) {
              offerRetryRef.current = window.setInterval(async () => {
                if (!offerPendingRef.current) return;
                try {
                  const off = await pc.createOffer();
                  await pc.setLocalDescription(off);
                  if (ws.readyState === WebSocket.OPEN) {
                    ws.send(JSON.stringify({ type: "offer", sdp: off.sdp, target_id: TARGET_ID }));
                    pushSignalLog("Retrying: re-sent offer to backend");
                  }
                } catch (e) {
                  console.warn("Offer retry failed", e);
                }
              }, 5000); // retry every 5s
            }
          } catch (e) {
            console.error("Failed to create/send offer", e);
            pushSignalLog("Failed to create/send offer");
          }
        }, 1000);
      };

      ws.onmessage = async (ev) => {
        try {
          const data = JSON.parse(ev.data);
          pushSignalLog(`WS message: ${JSON.stringify(data).slice(0, 300)}`);

          if (data?.type === "pong") {
            pushSignalLog("Received pong from server");
            return;
          }

          // Answer (remote responded)
          if (data?.type === "answer" && data.sdp) {
            pushSignalLog("Received SDP answer — applying remote description");
            try {
              await pc.setRemoteDescription({ type: "answer", sdp: data.sdp });
              offerPendingRef.current = false;
              if (offerRetryRef.current) {
                window.clearInterval(offerRetryRef.current);
                offerRetryRef.current = null;
              }
              setPeerMaybeOnline(true);
            } catch (e) {
              console.warn("Failed to set remote description", e);
            }
            setIsStarting(false);
            isStartingRef.current = false;
            return;
          }

          // ICE candidate from remote
          if (data?.type === "candidate" && data?.candidate) {
            try {
              await pc.addIceCandidate(data.candidate);
              pushSignalLog("Added remote ICE candidate");
            } catch (e) {
              console.warn("Failed to add remote ICE candidate", e);
            }
            return;
          }

          // Simple peer textual messages / AI messages
          if (data?.type === "ai_message" && typeof data?.text === "string") {
            const botMsg: Message = { id: crypto.randomUUID(), content: data.text, isUser: false, timestamp: nowISO() };
            setMessages((prev) => [...prev, botMsg]);
            pushSignalLog("AI message appended to conversation");
            return;
          }

          // If backend forwards unknown message types, just log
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
        setPeerMaybeOnline(false);
        if (pcRef.current) {
          try {
            pcRef.current.close();
          } catch {}
          pcRef.current = null;
        }
        // Clean up offer retry
        if (offerRetryRef.current) {
          window.clearInterval(offerRetryRef.current);
          offerRetryRef.current = null;
          offerPendingRef.current = false;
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
  };

  useEffect(() => {
  startCall();
  return () => stopCall();
}, [MY_ID, TARGET_ID]);

  // Toggle show video
  const toggleVideo = () => setShowVideo((s) => !s);



  /* ============================================================
     Text chat functions (unchanged, only cleaned slightly)
     ============================================================ */
  const handleEditCancel = () => {
    setEditingMessageId(null);
    setInput("");
  };

  const handleEditClick = (msg: Message) => {
    setInput(msg.content);
    setEditingMessageId(msg.id);
    setTimeout(() => {
      const el = document.querySelector<HTMLInputElement>("input[type='text']"); el?.focus(); el?.select();
    }, 50);
  };

  const handleDeleteMessage = (id: string) => setMessages((prev) => prev.filter((m) => m.id !== id));

  const handleClearChat = () => { if (confirm("Are you sure you want to clear the chat?")) setMessages([]); };

  const exportAsMarkdown = () => {
    const md = messages.map((msg) => `${msg.isUser ? "**User:**" : "**AI:**"}\n${msg.content}`).join("\n\n---\n\n");
    const blob = new Blob([md], { type: "text/markdown" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a"); a.href = url; a.download = "chat-history.md"; a.click(); URL.revokeObjectURL(url);
  };

  const exportAsPDF = () => {
    const doc = new jsPDF(); let y = 10;
    messages.forEach((msg, index) => {
      const role = msg.isUser ? "User" : "AI";
      const lines = doc.splitTextToSize(`${role}: ${msg.content}`, 180);
      doc.text(lines, 10, y);
      y += lines.length * 10 + 10;
      if (y > 280 && index !== messages.length - 1) { doc.addPage(); y = 10; }
    });
    doc.save("chat-history.pdf");
  };

  const handleCopy = (text: string) => navigator.clipboard.writeText(text).then(() => alert("Copied!")).catch(() => alert("Could not copy to clipboard"));
  const handleDownload = (text: string) => { const blob = new Blob([text], { type: "text/plain" }); const url = URL.createObjectURL(blob); const a = document.createElement("a"); a.href = url; a.download = "chat-output.txt"; a.click(); URL.revokeObjectURL(url); };

  /* ============================================================
     Speech (TTS)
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

  const stopSpeaking = () => { try { window.speechSynthesis.cancel(); } catch { } speechUtteranceRef.current = null; setIsSpeaking(false); };

  /* ============================================================
     Speech Recognition (STT)
     ============================================================ */
  const startVoice = () => {
    const SpeechRecognitionCtor = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRecognitionCtor) { alert("Speech recognition is not supported in this browser."); return; }
    try {
      const recognition = new SpeechRecognitionCtor();
      recognition.lang = "en-US";
      recognition.interimResults = false;
      recognition.continuous = false;
      recognition.onresult = (e: SpeechRecognitionEvent) => {
        const transcript = e.results?.[0]?.[0]?.transcript;
        if (transcript) setInput(transcript);
      };
      recognition.onerror = (e: any) => console.error("Speech recognition error", e);
      recognition.onend = () => setIsRecording(false);
      recognition.start();
      recognitionRef.current = recognition;
      setIsRecording(true);
    } catch (err) {
      console.error("Failed to start speech recognition", err);
      setIsRecording(false);
    }
  };

  const stopVoice = () => { try { recognitionRef.current?.stop(); } catch { } setIsRecording(false); };

  /* ============================================================
     handleSend - chat with AI + optional WS forwarding
     ============================================================ */
  const handleSend = async () => {
    if (!input.trim()) return;

    // editing flow
    if (editingMessageId) {
      const updatedMessages = messages.map((msg) => msg.id === editingMessageId ? { ...msg, content: input, timestamp: nowISO() } : msg);
      const editedIndex = updatedMessages.findIndex((m) => m.id === editingMessageId);
      const nextBotIndex = editedIndex + 1;
      const hasOldBotReply = nextBotIndex < updatedMessages.length && !updatedMessages[nextBotIndex].isUser;
      const cleanedMessages = hasOldBotReply ? updatedMessages.filter((_, i) => i !== nextBotIndex) : updatedMessages;
      setMessages(cleanedMessages);
      setEditingMessageId(null);
      setInput("");
      setIsTyping(true);

      const insertIndex = hasOldBotReply ? nextBotIndex : editedIndex + 1;

      try {
        const res = await sendToAgent(input);
        const newBotMsg: Message = { id: crypto.randomUUID(), content: res, isUser: false, timestamp: nowISO() };
        const newMessages = [...cleanedMessages.slice(0, insertIndex), newBotMsg, ...cleanedMessages.slice(insertIndex)];
        setMessages(newMessages);
        speak(res);
      } catch (err) {
        console.error("Failed to fetch AI reply on edit:", err);
        const errMsg: Message = { id: crypto.randomUUID(), content: "Error: Failed to get AI response. Please try again.", isUser: false, timestamp: nowISO() };
        const newMessages = [...cleanedMessages.slice(0, insertIndex), errMsg, ...cleanedMessages.slice(insertIndex)];
        setMessages(newMessages);
      } finally {
        setIsTyping(false);
      }
      return;
    }

    // normal flow
    const userMsg: Message = { id: crypto.randomUUID(), content: input, isUser: true, timestamp: nowISO() };
    setMessages((prev) => [...prev, userMsg]);
    setInput("");
    setIsTyping(true);

    try {
      const res = await sendToAgent(userMsg.content);
      const botMsg: Message = { id: crypto.randomUUID(), content: res, isUser: false, timestamp: nowISO() };
      setMessages((prev) => [...prev, botMsg]);

      // optionally send peer text
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: "user_text", text: userMsg.content, target_id: TARGET_ID }));
        pushSignalLog("Sent user_text to target via signaling");
      }

      speak(res);
    } catch (err) {
      console.error("Failed to fetch AI reply:", err);
      const errMsg: Message = { id: crypto.randomUUID(), content: "Error: Failed to get AI response. Please try again.", isUser: false, timestamp: nowISO() };
      setMessages((prev) => [...prev, errMsg]);
    } finally {
      setIsTyping(false);
    }
  };

  /* ============================================================
     Auto connect on mount & cleanup
     ============================================================ */
  useEffect(() => {
    // Auto-start only if showVideo toggled or page loaded with ?autostart=1
    // We'll auto-start so user sees connection attempts quickly
    startCall();

    return () => {
      stopCall();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [MY_ID, TARGET_ID]);

  /* ============================================================
     Small UI additions: allow changing IDs at runtime
     ============================================================ */

  const applyNewIds = (newMyId: string, newTargetId: string) => {
    // stop existing session and set new IDs -> restart
    stopCall();
    setMY_ID(newMyId);
    setTARGET_ID(newTargetId);
    setTimeout(() => startCall(), 300);
  };

  /* ============================================================
     Simple UI (keeps your original layout)
     ============================================================ */
  return (
    <div className="min-h-screen flex flex-col bg-gradient-to-br from-gray-100 to-gray-300 dark:from-gray-900 dark:to-gray-800">
      <header className="flex flex-wrap items-center justify-between gap-2 p-4 border-b bg-white dark:bg-gray-900 shadow flex-shrink-0 w-full">
        <div className="flex flex-col sm:flex-row sm:items-center">
          <h1 className="text-lg sm:text-2xl font-bold">💬 AI Chat Assistant</h1>
          <p className="text-xs sm:text-sm text-gray-500 sm:ml-2">Powered by Google Gemini (via your FastAPI)</p>
        </div>

        <div className="flex items-center gap-3">
          <button onClick={() => setShowVideo((s) => !s)} className="text-gray-500 dark:text-gray-300 text-sm whitespace-nowrap flex items-center gap-2">
            {showVideo ? (<><VideoOff className="w-4 h-4" /> Close Video</>) : (<><Video className="w-4 h-4" /> Open Video</>)}
          </button>

          <button onClick={() => setIsDark(!isDark)} className="text-gray-500 dark:text-gray-300 text-sm whitespace-nowrap">
            {isDark ? "☀️ Light Mode" : "🌙 Dark Mode"}
          </button>
        </div>
      </header>

      <main className="flex-1 overflow-y-auto p-2 sm:p-4 space-y-4 max-w-3xl w-full mx-auto">
        {showVideo && <>
          <div className="mb-2 flex gap-2 items-center">
            <div className="text-xs text-gray-600">My ID:</div>
            <input className="px-2 py-1 border rounded" value={MY_ID} onChange={(e) => setMY_ID(e.target.value)} />
            <div className="text-xs text-gray-600">Target ID:</div>
            <input className="px-2 py-1 border rounded" value={TARGET_ID} onChange={(e) => setTARGET_ID(e.target.value)} />
            <button onClick={() => applyNewIds(MY_ID, TARGET_ID)} className="px-2 py-1 bg-blue-600 text-white rounded">Apply</button>
          </div>

          <div className="mb-4">
            <div className="w-full bg-white dark:bg-gray-800 p-3 rounded-xl shadow">
              <div className="flex items-center justify-between mb-3">
                <h3 className="font-medium">🎥 Gemini Video Chat</h3>
                <div className="flex items-center gap-2">
                  {connected ? (
                    <button onClick={stopCall} className="text-sm px-3 py-1 rounded bg-red-500 text-white">Disconnect</button>
                  ) : (
                    <button onClick={startCall} disabled={isStarting} className={`text-sm px-3 py-1 rounded text-white ${isStarting ? "bg-gray-400" : "bg-blue-600 hover:bg-blue-700"}`}>
                      {isStarting ? "Starting..." : "Start Video Call"}
                    </button>
                  )}
                </div>
              </div>

              <div className="flex gap-3">
                <video ref={localVideoRef} autoPlay muted playsInline className="w-40 h-32 bg-black rounded" />
                <video ref={remoteVideoRef} autoPlay playsInline className="w-40 h-32 bg-black rounded" />
              </div>

              <div className="mt-3 text-xs text-gray-500">
                <div>Signaling: {BACKEND_URL}</div>
                <div>Connected: {connected ? "✅" : "❌"}</div>
                <div>Peer status: {peerMaybeOnline === null ? "Unknown" : peerMaybeOnline ? "Online (likely)" : "Offline / Not responding"}</div>
                <div>Reconnect attempts: {reconnectAttempts}</div>
              </div>

              <div className="mt-3 p-2 bg-gray-50 dark:bg-gray-700 rounded h-36 overflow-y-auto text-sm">
                {signalLog.map((s, i) => (<div key={i} className="text-xs">{s}</div>))}
              </div>
            </div>
          </div>
        </>}

        <AnimatePresence initial={false}>
          {messages.map((msg) => (
            <motion.div key={msg.id} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.3 }} className={`flex gap-2 items-start ${msg.isUser ? "justify-end" : "justify-start"}`}>
              <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-full bg-gray-200 dark:bg-gray-700 flex items-center justify-center text-xs sm:text-base">
                {msg.isUser ? "👤" : "🤖"}
              </div>

              <div className={`relative max-w-[85%] sm:max-w-[80%] md:max-w-[70%] p-2 sm:p-3 rounded-xl shadow text-sm whitespace-pre-wrap break-words ${msg.isUser ? "bg-blue-500 text-white" : "bg-white dark:bg-gray-700 text-gray-800 dark:text-gray-100"}`}>
                <div className="prose dark:prose-invert prose-sm max-w-none">
                  <ReactMarkdown remarkPlugins={[remarkGfm]} rehypePlugins={[rehypeHighlight]}>{msg.content}</ReactMarkdown>
                </div>

                <div className="flex justify-end gap-2 mt-2 text-xs">
                  <button onClick={() => handleCopy(msg.content)} title="Copy"><Copy className="w-4 h-4" /></button>

                  {!msg.isUser && <>
                    <button onClick={() => handleDownload(msg.content)} title="Download"><Download className="w-4 h-4" /></button>
                    <button onClick={() => handleDeleteMessage(msg.id)} title="Delete"><Trash className="w-4 h-4 text-red-500" /></button>
                  </>}

                  {msg.isUser && <>
                    <button onClick={() => handleEditClick(msg)} title="Edit"><Edit className="w-4 h-4" /></button>
                    <button onClick={() => handleDeleteMessage(msg.id)} title="Delete"><Trash className="w-4 h-4 text-red-500" /></button>
                  </>}
                </div>

                <div className="text-right text-gray-400 text-[10px] mt-1">{new Date(msg.timestamp).toLocaleTimeString()}</div>
              </div>
            </motion.div>
          ))}

          {isTyping && (
            <motion.div key="typing" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="text-gray-400 italic flex items-center gap-2">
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
              <button onClick={handleEditCancel} className="text-sm text-gray-600 hover:underline">Cancel Edit</button>
            </div>
          </div>
        )}

        <div className="flex flex-wrap gap-2 justify-end text-sm text-blue-600">
          <button onClick={exportAsMarkdown} className="hover:underline">⬇️ Export Markdown</button>
          <button onClick={exportAsPDF} className="hover:underline">📄 Export PDF</button>
          <button onClick={handleClearChat} className="text-red-500 hover:underline">🗑️ Clear Chat</button>
        </div>

        <div className="flex gap-2 items-center">
          <input type="text" value={input} onChange={(e) => setInput(e.target.value)} onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); handleSend(); }
            if (e.key === "Escape") { handleEditCancel(); }
          }} placeholder="Type your message..." className="flex-1 px-3 py-2 rounded-xl border border-gray-300 dark:border-gray-600 focus:outline-none focus:ring-2 focus:ring-blue-400 dark:bg-gray-800 dark:text-white text-sm" />

          <button onClick={handleSend} className="p-2 rounded-full bg-blue-500 hover:bg-blue-600 text-white shadow-md" title="Send"><Send className="h-5 w-5" /></button>

          <button onClick={isRecording ? stopVoice : startVoice} className={`p-2 rounded-full ${isRecording ? "bg-red-500" : "bg-green-500"} text-white shadow-md`} title={isRecording ? "Stop Recording" : "Start Recording"}>
            {isRecording ? <StopCircle className="h-5 w-5" /> : <Mic className="h-5 w-5" />}
          </button>

          {isSpeaking && (
            <button onClick={stopSpeaking} className="p-2 rounded-full bg-yellow-500 hover:bg-yellow-600 text-white shadow-md" title="Stop Voice Output">
              <StopCircle className="h-5 w-5" />
            </button>
          )}
        </div>
      </footer>
    </div>
  );
}
