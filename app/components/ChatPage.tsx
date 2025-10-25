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

type SpeechRecognition = any;
type SpeechRecognitionEvent = any;

interface Message {
  id: string;
  content: string;
  isUser: boolean;
  timestamp: string; // ISO string
}

/**
 * GeminiVideoChat
 * - Simple in-file video chat widget that starts a WebRTC connection to your backend /webrtc WebSocket.
 * - Kept intentionally minimal so it doesn't interfere with your existing chat logic.
 */
/**
 * GeminiVideoChat
 * - WebRTC video call between user and AI agent via FastAPI WebSocket.
 * - Includes clean stopCall() and heartbeat keepalive.
 */
function GeminiVideoChat() {
  const localVideo = useRef<HTMLVideoElement | null>(null);
  const remoteVideo = useRef<HTMLVideoElement | null>(null);
  const [connected, setConnected] = useState(false);
  const [isStarting, setIsStarting] = useState(false);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const heartbeatRef = useRef<NodeJS.Timeout | null>(null);

  // 🛑 Stop Call — clean everything
  const stopCall = () => {
    console.log("🛑 Stopping call...");

    // Stop local video/audio
    const localStream = localVideo.current?.srcObject as MediaStream | null;
    localStream?.getTracks().forEach((t) => t.stop());
    if (localVideo.current) localVideo.current.srcObject = null;

    // Stop remote video
    const remoteStream = remoteVideo.current?.srcObject as MediaStream | null;
    remoteStream?.getTracks().forEach((t) => t.stop());
    if (remoteVideo.current) remoteVideo.current.srcObject = null;

    // Close peer connection + WebSocket
    pcRef.current?.close();
    pcRef.current = null;

    if (wsRef.current) {
      wsRef.current.close();
      wsRef.current = null;
    }

    // Stop heartbeat
    if (heartbeatRef.current) clearInterval(heartbeatRef.current);

    setConnected(false);
    setIsStarting(false);
  };

  // 🎥 Start Call — open webcam + create offer + connect to backend WebSocket
 // inside startCall() — full replacement for that part in your ChatPage.tsx
const startCall = async () => {
  if (isStarting || connected) return;
  setIsStarting(true);

  try {
    const pc = new RTCPeerConnection();
    pcRef.current = pc;

    // Local stream (camera + mic)
    const stream = await navigator.mediaDevices.getUserMedia({
      video: true,
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
      },
    });

    // show local preview
    if (localVideo.current) localVideo.current.srcObject = stream;

    // add each local track to the RTCPeerConnection
    stream.getTracks().forEach((track) => pc.addTrack(track, stream));

    // Remote video handler
    pc.ontrack = (event) => {
      if (remoteVideo.current && !remoteVideo.current.srcObject) {
        remoteVideo.current.srcObject = event.streams[0];
      }
    };

    // Send ICE candidates to server as they appear
    pc.onicecandidate = (ev) => {
      // ev.candidate will be null when gathering finished; still send it if you want to signal end-of-candidates
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: "candidate", candidate: ev.candidate }));
      }
    };

    // Create offer AFTER adding local tracks
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);

    // Open WebSocket
    const ws = new WebSocket("ws://localhost:8009/webrtc");
    wsRef.current = ws;

    ws.onopen = () => {
      console.log("✅ WebSocket open");
      // Send initial SDP offer
      ws.send(JSON.stringify({ sdp: pc.localDescription?.sdp, type: pc.localDescription?.type }));

      // Heartbeat / Keepalive (to prevent Chrome timeout)
      heartbeatRef.current = setInterval(() => {
        if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "ping" }));
      }, 15000);
    };

    ws.onmessage = async (ev) => {
      try {
        const data = JSON.parse(ev.data);

        // remote SDP answer
        if (data?.sdp && data?.type) {
          await pc.setRemoteDescription({ sdp: data.sdp, type: data.type });
          setConnected(true);
          setIsStarting(false);
          console.log("🎥 WebRTC connected");
          return;
        }

        // incoming ICE candidate from server
        if (data?.type === "candidate") {
          // data.candidate might be null (end-of-candidates). Guard it.
          if (data.candidate) {
            try {
              await pc.addIceCandidate(new RTCIceCandidate(data.candidate));
            } catch (err) {
              console.warn("Failed to add remote ICE candidate:", err);
            }
          }
          return;
        }

        if (data?.type === "pong") {
          // heartbeat OK
        }
      } catch (err) {
        console.error("WebSocket message error:", err);
      }
    };

    ws.onerror = (err) => {
      console.error("WebSocket error:", err);
      alert("WebSocket error while initiating video call");
      setIsStarting(false);
      stopCall();
    };

    ws.onclose = () => {
      console.log("WebSocket closed");
      stopCall();
    };
  } catch (err) {
    console.error("Error starting video call:", err);
    alert("Unable to start video call. Please allow camera and microphone permissions.");
    stopCall();
  }
};

  return (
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
                isStarting ? "bg-gray-400" : "bg-blue-600 hover:bg-blue-700"
              }`}
            >
              {isStarting ? "Starting..." : "Start Video Call"}
            </button>
          )}
        </div>
      </div>

      <div className="flex gap-3">
        <video ref={localVideo} autoPlay muted playsInline className="w-40 h-32 bg-black rounded" />
        <video ref={remoteVideo} autoPlay playsInline className="w-40 h-32 bg-black rounded" />
      </div>
    </div>
  );
}


export default function ChatPage() {
  const [input, setInput] = useState("");
  const [messages, setMessages] = useState<Message[]>([]);
  const [isTyping, setIsTyping] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [editingMessageId, setEditingMessageId] = useState<string | null>(null);
  const [isDark, setIsDark] = useState<boolean>(false);
  const [showVideo, setShowVideo] = useState<boolean>(false);

  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const recognitionRef = useRef<SpeechRecognition | null>(null);
  const speechUtteranceRef = useRef<SpeechSynthesisUtterance | null>(null);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, isTyping]);

  useEffect(() => {
    if (isDark) document.documentElement.classList.add("dark");
    else document.documentElement.classList.remove("dark");
  }, [isDark]);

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
    } catch (e) {
      /* ignore */
    }
    speechUtteranceRef.current = null;
    setIsSpeaking(false);
  };

  const startVoice = () => {
    const SpeechRecognitionCtor = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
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

  const stopVoice = () => {
    try {
      recognitionRef.current?.stop();
    } catch (e) {
      /* ignore */
    }
    setIsRecording(false);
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

  const handleDeleteMessage = (id: string) => {
    setMessages((prev) => prev.filter((msg) => msg.id !== id));
  };

  const handleClearChat = () => {
    if (confirm("Are you sure you want to clear the chat?")) {
      setMessages([]);
    }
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

  const handleEditCancel = () => {
    setEditingMessageId(null);
    setInput("");
  };

  // Main send handler. Supports editing and normal send flows.
  const handleSend = async () => {
    if (!input.trim()) return;

    // ---------- Editing flow ----------
    if (editingMessageId) {
      const updatedMessages = messages.map((msg) =>
        msg.id === editingMessageId ? { ...msg, content: input, timestamp: new Date().toISOString() } : msg
      );

      const editedIndex = updatedMessages.findIndex((m) => m.id === editingMessageId);
      const nextBotIndex = editedIndex + 1;

      const hasOldBotReply = nextBotIndex < updatedMessages.length && !updatedMessages[nextBotIndex].isUser;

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
          timestamp: new Date().toISOString(),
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
          timestamp: new Date().toISOString(),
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

    // ---------- Normal send flow ----------
    const userMsg: Message = {
      id: crypto.randomUUID(),
      content: input,
      isUser: true,
      timestamp: new Date().toISOString(),
    };

    setMessages((prev) => [...prev, userMsg]);
    setInput("");
    setIsTyping(true);

    try {
      const res = await sendToAgent(input);
      const botMsg: Message = {
        id: crypto.randomUUID(),
        content: res,
        isUser: false,
        timestamp: new Date().toISOString(),
      };

      setMessages((prev) => [...prev, botMsg]);
      speak(res);
    } catch (err) {
      console.error("Failed to fetch AI reply:", err);
      const errMsg: Message = {
        id: crypto.randomUUID(),
        content: "Error: Failed to get AI response. Please try again.",
        isUser: false,
        timestamp: new Date().toISOString(),
      };
      setMessages((prev) => [...prev, errMsg]);
    } finally {
      setIsTyping(false);
    }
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

  return (
    <div className="min-h-screen flex flex-col bg-gradient-to-br from-gray-100 to-gray-300 dark:from-gray-900 dark:to-gray-800">
      <header className="flex flex-wrap items-center justify-between gap-2 p-4 border-b bg-white dark:bg-gray-900 shadow flex-shrink-0 w-full">
        <div className="flex flex-col sm:flex-row sm:items-center">
          <h1 className="text-lg sm:text-2xl font-bold">💬 AI Chat Assistant</h1>
          <p className="text-xs sm:text-sm text-gray-500 sm:ml-2">Powered by Google Gemini</p>
        </div>

        <div className="flex items-center gap-3">
          <button
            onClick={() => setShowVideo((s) => !s)}
            className="text-gray-500 dark:text-gray-300 text-sm whitespace-nowrap flex items-center gap-2"
          >
            {showVideo ? <><VideoOff className="w-4 h-4" /> Close Video</> : <><Video className="w-4 h-4" /> Open Video</>}
          </button>

          <button onClick={() => setIsDark(!isDark)} className="text-gray-500 dark:text-gray-300 text-sm whitespace-nowrap">
            {isDark ? "☀️ Light Mode" : "🌙 Dark Mode"}
          </button>
        </div>
      </header>

      <main className="flex-1 overflow-y-auto p-2 sm:p-4 space-y-4 max-w-3xl w-full mx-auto">
        {showVideo && (
          <div className="mb-4">
            <GeminiVideoChat />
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
              className={`flex gap-2 items-start ${msg.isUser ? "justify-end" : "justify-start"}`}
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
                  <ReactMarkdown remarkPlugins={[remarkGfm]} rehypePlugins={[rehypeHighlight]}>
                    {msg.content}
                  </ReactMarkdown>
                </div>

                <div className="flex justify-end gap-2 mt-2 text-xs">
                  <button onClick={() => handleCopy(msg.content)} title="Copy">
                    <Copy className="w-4 h-4" />
                  </button>

                  {!msg.isUser && (
                    <>
                      <button onClick={() => handleDownload(msg.content)} title="Download">
                        <Download className="w-4 h-4" />
                      </button>
                      <button onClick={() => handleDeleteMessage(msg.id)} title="Delete">
                        <Trash className="w-4 h-4 text-red-500" />
                      </button>
                    </>
                  )}

                  {msg.isUser && (
                    <>
                      <button
                        onClick={() => handleEditClick(msg)}
                        title="Edit"
                      >
                        <Edit className="w-4 h-4" />
                      </button>
                      <button onClick={() => handleDeleteMessage(msg.id)} title="Delete">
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
              <button onClick={handleEditCancel} className="text-sm text-gray-600 hover:underline">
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
          <button onClick={handleClearChat} className="text-red-500 hover:underline">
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
            className={`p-2 rounded-full ${isRecording ? "bg-red-500" : "bg-green-500"} text-white shadow-md`}
            title={isRecording ? "Stop Recording" : "Start Recording"}
          >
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
