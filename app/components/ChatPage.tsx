"use client";

import React, { useEffect, useRef, useState, useCallback } from "react";
import {
  Mic,
  MicOff,
  Send,
  StopCircle,
  Copy,
  Check,
  CheckCheck,
  Phone,
  PhoneOff,
  PhoneIncoming,
  Video,
  VideoOff,
  MoreVertical,
  Smile,
  ArrowLeft,
  X,
  Trash2,
  Edit3,
  Volume2,
  VolumeX,
  MessageCircle,
  Bot,
  User,
  Users,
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
  status?: "sending" | "sent" | "delivered" | "read";
  type?: "text" | "call" | "system";
  callType?: "voice" | "video";
  callDuration?: number;
  chatMode?: "direct" | "ai";
}

type CallState = "idle" | "calling" | "ringing" | "in-call" | "ended";
type CallType = "voice" | "video";
type CallMode = "direct" | "ai-translated";
type ChatMode = "direct" | "ai";

/* ---------------------------
   Defaults & runtime config
   --------------------------- */
const REMOTE_BACKEND = "sabine-mustiest-scornedly.ngrok-free.dev";
const DEFAULT_HOST = "192.168.0.118:8009";

/* ---------------------------
   Helper utilities
   --------------------------- */
const nowISO = () => new Date().toISOString();

const formatTime = (timestamp: string) => {
  return new Date(timestamp).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  });
};

const formatDate = (timestamp: string) => {
  const date = new Date(timestamp);
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);

  if (date.toDateString() === today.toDateString()) return "Today";
  if (date.toDateString() === yesterday.toDateString()) return "Yesterday";
  return date.toLocaleDateString([], { month: "short", day: "numeric" });
};

const formatDuration = (seconds: number) => {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${mins}:${secs.toString().padStart(2, "0")}`;
};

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
  const [selectedMessage, setSelectedMessage] = useState<string | null>(null);
  const [showMenu, setShowMenu] = useState(false);
  const [chatMode, setChatMode] = useState<ChatMode>("direct");
  const [peerOnline, setPeerOnline] = useState(false);

  // Call state
  const [callState, setCallState] = useState<CallState>("idle");
  const [callType, setCallType] = useState<CallType>("video");
  const [callMode, setCallMode] = useState<CallMode>("direct");
  const [showCallOptions, setShowCallOptions] = useState(false);
  const [incomingCall, setIncomingCall] = useState<{ from: string; type: CallType; mode?: CallMode; sdp?: string } | null>(null);
  const [callDuration, setCallDuration] = useState(0);
  const [isMuted, setIsMuted] = useState(false);
  const [isVideoOff, setIsVideoOff] = useState(false);
  const [isSpeakerOn, setIsSpeakerOn] = useState(true);
  const callTimerRef = useRef<number | null>(null);

  // IDs
  const getUrlParam = (k: string) => {
    if (typeof window === "undefined") return null;
    try {
      const u = new URL(window.location.href);
      return u.searchParams.get(k);
    } catch {
      return null;
    }
  };

  const [MY_ID] = useState<string>(getUrlParam("user") || "user_Muhammad_Javaid");
  const [TARGET_ID] = useState<string>(getUrlParam("target") || "user_Amna");
  const [targetName] = useState<string>(getUrlParam("target") || "user_Amna");

  // Refs
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const recognitionRef = useRef<SpeechRecognition | null>(null);
  const speechUtteranceRef = useRef<SpeechSynthesisUtterance | null>(null);
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const heartbeatRef = useRef<number | null>(null);
  const isStartingRef = useRef(false);

  // Connection state
  const [connected, setConnected] = useState(false);
  const [wsConnected, setWsConnected] = useState(false);

  // Compute backend URL
  const getBackendUrl = useCallback(() => {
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
      host.startsWith("https") ||
      host.includes("ngrok") ||
      window.location.protocol === "https:";
    const scheme = useSecure ? "wss" : "ws";
    return `${scheme}://${host.replace(/^https?:\/\//, "").replace(/\/$/, "")}/webrtc/${MY_ID}`;
  }, [MY_ID]);

  // Autoscroll
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, isTyping]);

  // Call duration timer
  useEffect(() => {
    if (callState === "in-call") {
      callTimerRef.current = window.setInterval(() => {
        setCallDuration((d) => d + 1);
      }, 1000);
    } else {
      if (callTimerRef.current) {
        window.clearInterval(callTimerRef.current);
        callTimerRef.current = null;
      }
      if (callState === "idle") {
        setCallDuration(0);
      }
    }
    return () => {
      if (callTimerRef.current) window.clearInterval(callTimerRef.current);
    };
  }, [callState]);

  // Cleanup WebRTC
  const cleanupCall = useCallback(() => {
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((t) => t.stop());
      localStreamRef.current = null;
    }
    if (localVideoRef.current) localVideoRef.current.srcObject = null;
    if (remoteVideoRef.current) remoteVideoRef.current.srcObject = null;
    if (pcRef.current) {
      try { pcRef.current.close(); } catch {}
      pcRef.current = null;
    }
    setConnected(false);
    setCallState("idle");
    setIncomingCall(null);
  }, []);

  // End call
  const endCall = useCallback(() => {
    if (callState === "in-call" && callDuration > 0) {
      const modeLabel = callMode === "ai-translated" ? " (AI Translated)" : "";
      const callMsg: Message = {
        id: crypto.randomUUID(),
        content: `${callType === "video" ? "Video" : "Voice"} call${modeLabel} ended`,
        isUser: true,
        timestamp: nowISO(),
        status: "read",
        type: "call",
        callType: callType,
        callDuration: callDuration,
      };
      setMessages((prev) => [...prev, callMsg]);
    }

    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: "call_end", target_id: TARGET_ID }));
    }

    cleanupCall();
  }, [callState, callDuration, callType, callMode, TARGET_ID, cleanupCall]);

  // Initialize WebSocket connection
  const initWebSocket = useCallback(() => {
    if (wsRef.current?.readyState === WebSocket.OPEN) return;

    const url = getBackendUrl();
    const ws = new WebSocket(url);
    wsRef.current = ws;

    ws.onopen = () => {
      console.log("WebSocket connected");
      setWsConnected(true);
      ws.send(JSON.stringify({ type: "register", user_id: MY_ID }));

      heartbeatRef.current = window.setInterval(() => {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: "ping" }));
        }
      }, 15000);
    };

    ws.onmessage = async (ev) => {
      try {
        const data = JSON.parse(ev.data);

        if (data?.type === "pong") return;

        // Peer online status
        if (data?.type === "peer_online") {
          setPeerOnline(true);
          return;
        }
        if (data?.type === "peer_offline") {
          setPeerOnline(false);
          return;
        }

        // Direct text message from peer
        if (data?.type === "direct_message" && data?.content) {
          const newMsg: Message = {
            id: data.message_id || crypto.randomUUID(),
            content: data.content,
            isUser: false,
            timestamp: data.timestamp || nowISO(),
            status: "read",
            type: "text",
            chatMode: "direct",
          };
          setMessages((prev) => [...prev, newMsg]);

          // Send read receipt
          ws.send(JSON.stringify({ type: "message_read", message_id: newMsg.id, target_id: data.from_id || TARGET_ID }));
          return;
        }

        // Message delivered receipt
        if (data?.type === "message_delivered" && data?.message_id) {
          setMessages((prev) =>
            prev.map((m) => (m.id === data.message_id ? { ...m, status: "delivered" as const } : m))
          );
          return;
        }

        // Message read receipt
        if (data?.type === "message_read" && data?.message_id) {
          setMessages((prev) =>
            prev.map((m) => (m.id === data.message_id ? { ...m, status: "read" as const } : m))
          );
          return;
        }

        // Typing indicator
        if (data?.type === "typing_start") {
          setIsTyping(true);
          return;
        }
        if (data?.type === "typing_stop") {
          setIsTyping(false);
          return;
        }

        // Incoming call offer
        if (data?.type === "offer" && data.sdp) {
          if (callState === "idle") {
            setIncomingCall({
              from: data.from_id || TARGET_ID,
              type: data.call_type || "video",
              mode: data.call_mode || "direct",
              sdp: data.sdp
            });
            setCallState("ringing");
          }
          return;
        }

        // Call accepted - answer received
        if (data?.type === "answer" && data.sdp && pcRef.current) {
          try {
            await pcRef.current.setRemoteDescription({ type: "answer", sdp: data.sdp });
            setCallState("in-call");
          } catch {}
          return;
        }

        // Call rejected or ended
        if (data?.type === "call_rejected" || data?.type === "call_end") {
          cleanupCall();
          return;
        }

        // ICE candidate
        if (data?.type === "candidate" && data?.candidate && pcRef.current) {
          try { await pcRef.current.addIceCandidate(data.candidate); } catch {}
          return;
        }

        // AI message
        if (data?.type === "ai_message" && typeof data?.text === "string") {
          const botMsg: Message = {
            id: crypto.randomUUID(),
            content: data.text,
            isUser: false,
            timestamp: nowISO(),
            status: "read",
            type: "text",
            chatMode: "ai",
          };
          setMessages((prev) => [...prev, botMsg]);
          return;
        }
      } catch {}
    };

    ws.onerror = () => {
      console.log("WebSocket error");
      setWsConnected(false);
    };

    ws.onclose = () => {
      console.log("WebSocket closed");
      setWsConnected(false);
      if (heartbeatRef.current) window.clearInterval(heartbeatRef.current);

      reconnectTimerRef.current = window.setTimeout(() => {
        initWebSocket();
      }, 3000);
    };
  }, [MY_ID, TARGET_ID, getBackendUrl, callState, cleanupCall]);

  // Start call
  const startCall = useCallback(async (type: CallType, mode: CallMode = "direct") => {
    if (isStartingRef.current || callState !== "idle") return;

    isStartingRef.current = true;
    setCallType(type);
    setCallMode(mode);
    setCallState("calling");
    setShowCallOptions(false);

    try {
      const constraints = {
        audio: { echoCancellation: true, noiseSuppression: true },
        video: type === "video",
      };
      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      localStreamRef.current = stream;

      if (type === "video" && localVideoRef.current) {
        localVideoRef.current.srcObject = stream;
      }

      const pc = new RTCPeerConnection({
        iceServers: [{ urls: "stun:stun.l.google.com:19302" }],
      });
      pcRef.current = pc;

      stream.getTracks().forEach((track) => pc.addTrack(track, stream));

      const remoteStream = new MediaStream();
      if (remoteVideoRef.current) remoteVideoRef.current.srcObject = remoteStream;

      pc.ontrack = (event) => {
        event.streams[0]?.getTracks().forEach((t) => remoteStream.addTrack(t));
      };

      pc.onconnectionstatechange = () => {
        const state = pc.connectionState;
        setConnected(state === "connected");
        if (state === "connected") {
          setCallState("in-call");
        } else if (state === "failed" || state === "disconnected") {
          cleanupCall();
        }
      };

      pc.onicecandidate = (ev) => {
        if (ev.candidate && wsRef.current?.readyState === WebSocket.OPEN) {
          wsRef.current.send(
            JSON.stringify({ type: "candidate", candidate: ev.candidate, target_id: TARGET_ID })
          );
        }
      };

      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);

      if (wsRef.current?.readyState === WebSocket.OPEN) {
        wsRef.current.send(
          JSON.stringify({
            type: "offer",
            sdp: offer.sdp,
            target_id: TARGET_ID,
            call_type: type,
            call_mode: mode,
            from_id: MY_ID,
          })
        );
      }
    } catch (err) {
      console.error("Failed to start call:", err);
      cleanupCall();
    } finally {
      isStartingRef.current = false;
    }
  }, [callState, MY_ID, TARGET_ID, cleanupCall]);

  // Accept incoming call
  const acceptCall = useCallback(async () => {
    if (!incomingCall) return;

    setCallType(incomingCall.type);
    setCallMode(incomingCall.mode || "direct");
    setCallState("in-call");

    try {
      const constraints = {
        audio: { echoCancellation: true, noiseSuppression: true },
        video: incomingCall.type === "video",
      };
      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      localStreamRef.current = stream;

      if (incomingCall.type === "video" && localVideoRef.current) {
        localVideoRef.current.srcObject = stream;
      }

      const pc = new RTCPeerConnection({
        iceServers: [{ urls: "stun:stun.l.google.com:19302" }],
      });
      pcRef.current = pc;

      stream.getTracks().forEach((track) => pc.addTrack(track, stream));

      const remoteStream = new MediaStream();
      if (remoteVideoRef.current) remoteVideoRef.current.srcObject = remoteStream;

      pc.ontrack = (event) => {
        event.streams[0]?.getTracks().forEach((t) => remoteStream.addTrack(t));
      };

      pc.onconnectionstatechange = () => {
        setConnected(pc.connectionState === "connected");
      };

      pc.onicecandidate = (ev) => {
        if (ev.candidate && wsRef.current?.readyState === WebSocket.OPEN) {
          wsRef.current.send(
            JSON.stringify({ type: "candidate", candidate: ev.candidate, target_id: incomingCall.from })
          );
        }
      };

      await pc.setRemoteDescription({ type: "offer", sdp: incomingCall.sdp });
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);

      if (wsRef.current?.readyState === WebSocket.OPEN) {
        wsRef.current.send(
          JSON.stringify({ type: "answer", sdp: answer.sdp, target_id: incomingCall.from })
        );
      }

      setIncomingCall(null);
    } catch (err) {
      console.error("Failed to accept call:", err);
      rejectCall();
    }
  }, [incomingCall]);

  // Reject incoming call
  const rejectCall = useCallback(() => {
    if (wsRef.current?.readyState === WebSocket.OPEN && incomingCall) {
      wsRef.current.send(
        JSON.stringify({ type: "call_rejected", target_id: incomingCall.from })
      );
    }
    setIncomingCall(null);
    setCallState("idle");
  }, [incomingCall]);

  // Toggle mute
  const toggleMute = useCallback(() => {
    if (localStreamRef.current) {
      localStreamRef.current.getAudioTracks().forEach((t) => {
        t.enabled = isMuted;
      });
      setIsMuted(!isMuted);
    }
  }, [isMuted]);

  // Toggle video
  const toggleVideo = useCallback(() => {
    if (localStreamRef.current) {
      localStreamRef.current.getVideoTracks().forEach((t) => {
        t.enabled = isVideoOff;
      });
      setIsVideoOff(!isVideoOff);
    }
  }, [isVideoOff]);

  // Initialize WebSocket on mount
  useEffect(() => {
    initWebSocket();
    return () => {
      cleanupCall();
      if (wsRef.current) wsRef.current.close();
      if (heartbeatRef.current) window.clearInterval(heartbeatRef.current);
      if (reconnectTimerRef.current) window.clearTimeout(reconnectTimerRef.current);
    };
  }, [initWebSocket, cleanupCall]);

  /* ============================================================
     Message handlers
     ============================================================ */
  const sendTypingIndicator = (typing: boolean) => {
    if (wsRef.current?.readyState === WebSocket.OPEN && chatMode === "direct") {
      wsRef.current.send(JSON.stringify({
        type: typing ? "typing_start" : "typing_stop",
        target_id: TARGET_ID
      }));
    }
  };

  const handleSend = async () => {
    if (!input.trim()) return;

    const msgId = crypto.randomUUID();
    const userMsg: Message = {
      id: msgId,
      content: input,
      isUser: true,
      timestamp: nowISO(),
      status: "sending",
      type: "text",
      chatMode: chatMode,
    };
    setMessages((prev) => [...prev, userMsg]);
    setInput("");
    sendTypingIndicator(false);

    if (chatMode === "direct") {
      // Direct message to peer
      if (wsRef.current?.readyState === WebSocket.OPEN) {
        wsRef.current.send(
          JSON.stringify({
            type: "direct_message",
            content: userMsg.content,
            message_id: msgId,
            target_id: TARGET_ID,
            from_id: MY_ID,
            timestamp: userMsg.timestamp,
          })
        );
        // Update to sent
        setTimeout(() => {
          setMessages((prev) =>
            prev.map((m) => (m.id === msgId ? { ...m, status: "sent" as const } : m))
          );
        }, 300);
      }
    } else {
      // AI Chat mode
      setTimeout(() => {
        setMessages((prev) =>
          prev.map((m) => (m.id === msgId ? { ...m, status: "sent" as const } : m))
        );
      }, 300);

      setIsTyping(true);
      try {
        const res = await sendToAgent(userMsg.content);
        const botMsg: Message = {
          id: crypto.randomUUID(),
          content: res,
          isUser: false,
          timestamp: nowISO(),
          status: "read",
          type: "text",
          chatMode: "ai",
        };
        setMessages((prev) => [
          ...prev.map((m) => (m.id === msgId ? { ...m, status: "read" as const } : m)),
          botMsg,
        ]);
        speak(res);
      } catch {
        setMessages((prev) => [
          ...prev,
          {
            id: crypto.randomUUID(),
            content: "Sorry, I couldn't process your request. Please try again.",
            isUser: false,
            timestamp: nowISO(),
            status: "read",
            type: "text",
            chatMode: "ai",
          },
        ]);
      } finally {
        setIsTyping(false);
      }
    }
  };

  const handleEditCancel = () => {
    setEditingMessageId(null);
    setInput("");
  };

  const handleEditClick = (msg: Message) => {
    setInput(msg.content);
    setEditingMessageId(msg.id);
    setSelectedMessage(null);
  };

  const handleDeleteMessage = (id: string) => {
    setMessages((prev) => prev.filter((m) => m.id !== id));
    setSelectedMessage(null);
  };

  const handleClearChat = () => {
    if (confirm("Clear all messages?")) setMessages([]);
    setShowMenu(false);
  };

  const handleCopy = (text: string) => {
    navigator.clipboard.writeText(text);
    setSelectedMessage(null);
  };

  const exportAsPDF = () => {
    const doc = new jsPDF();
    let y = 10;
    messages.forEach((msg, index) => {
      if (msg.type === "text") {
        const role = msg.isUser ? "You" : (msg.chatMode === "ai" ? "AI" : targetName);
        const lines = doc.splitTextToSize(`${role}: ${msg.content}`, 180);
        doc.text(lines, 10, y);
        y += lines.length * 10 + 10;
        if (y > 280 && index !== messages.length - 1) {
          doc.addPage();
          y = 10;
        }
      }
    });
    doc.save("chat-history.pdf");
    setShowMenu(false);
  };

  /* ============================================================
     Speech handlers
     ============================================================ */
  const speak = (text: string) => {
    if (!text || !isSpeakerOn) return;
    const synth = window.speechSynthesis;
    try {
      synth.cancel();
      const utter = new SpeechSynthesisUtterance(text);
      utter.onstart = () => setIsSpeaking(true);
      utter.onend = () => setIsSpeaking(false);
      utter.onerror = () => setIsSpeaking(false);
      synth.speak(utter);
      speechUtteranceRef.current = utter;
    } catch {
      setIsSpeaking(false);
    }
  };

  const stopSpeaking = () => {
    try { window.speechSynthesis.cancel(); } catch {}
    speechUtteranceRef.current = null;
    setIsSpeaking(false);
  };

  const startVoiceInput = () => {
    const SpeechRecognitionCtor =
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRecognitionCtor) {
      alert("Speech recognition not supported in this browser.");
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
      recognition.onend = () => setIsRecording(false);
      recognition.start();
      recognitionRef.current = recognition;
      setIsRecording(true);
    } catch {
      setIsRecording(false);
    }
  };

  const stopVoiceInput = () => {
    try { recognitionRef.current?.stop(); } catch {}
    setIsRecording(false);
  };

  // Group messages by date
  const groupedMessages = messages.reduce((acc, msg) => {
    const date = formatDate(msg.timestamp);
    if (!acc[date]) acc[date] = [];
    acc[date].push(msg);
    return acc;
  }, {} as Record<string, Message[]>);

  // Render message status icon
  const renderStatusIcon = (status?: string) => {
    switch (status) {
      case "sending":
        return <div className="w-3 h-3 border border-[#8696a0] border-t-transparent rounded-full animate-spin" />;
      case "sent":
        return <Check className="w-4 h-4 text-[#8696a0]" />;
      case "delivered":
        return <CheckCheck className="w-4 h-4 text-[#8696a0]" />;
      case "read":
        return <CheckCheck className="w-4 h-4 text-[#53bdeb]" />;
      default:
        return null;
    }
  };

  /* ============================================================
     UI
     ============================================================ */
  return (
    <div className="h-screen flex flex-col bg-[#111b21]">
      {/* Call Options Modal */}
      <AnimatePresence>
        {showCallOptions && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4"
            onClick={() => setShowCallOptions(false)}
          >
            <motion.div
              initial={{ scale: 0.9, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.9, opacity: 0 }}
              className="bg-[#202c33] rounded-2xl p-6 w-full max-w-sm shadow-xl"
              onClick={(e) => e.stopPropagation()}
            >
              <h2 className="text-white text-xl font-semibold text-center mb-2">Start a Call</h2>
              <p className="text-[#8696a0] text-sm text-center mb-6">Choose your call type</p>

              {/* Direct Call Section */}
              <div className="mb-6">
                <h3 className="text-[#00a884] font-medium mb-3 flex items-center gap-2">
                  <Phone className="w-4 h-4" />
                  Direct Call
                </h3>
                <p className="text-[#8696a0] text-xs mb-3">Original voice - no AI processing</p>
                <div className="flex gap-3">
                  <button
                    onClick={() => startCall("voice", "direct")}
                    className="flex-1 bg-[#00a884] hover:bg-[#06cf9c] text-white py-3 px-4 rounded-xl flex items-center justify-center gap-2 transition-colors"
                  >
                    <Phone className="w-5 h-5" />
                    <span>Voice</span>
                  </button>
                  <button
                    onClick={() => startCall("video", "direct")}
                    className="flex-1 bg-[#00a884] hover:bg-[#06cf9c] text-white py-3 px-4 rounded-xl flex items-center justify-center gap-2 transition-colors"
                  >
                    <Video className="w-5 h-5" />
                    <span>Video</span>
                  </button>
                </div>
              </div>

              {/* AI Translated Call Section */}
              <div className="mb-6">
                <h3 className="text-[#53bdeb] font-medium mb-3 flex items-center gap-2">
                  <span>🌐</span>
                  AI Translated Call
                </h3>
                <p className="text-[#8696a0] text-xs mb-3">Voice translation through AI agent</p>
                <div className="flex gap-3">
                  <button
                    onClick={() => startCall("voice", "ai-translated")}
                    className="flex-1 bg-[#53bdeb] hover:bg-[#6ec9ef] text-[#111b21] py-3 px-4 rounded-xl flex items-center justify-center gap-2 transition-colors font-medium"
                  >
                    <Phone className="w-5 h-5" />
                    <span>Voice</span>
                  </button>
                  <button
                    onClick={() => startCall("video", "ai-translated")}
                    className="flex-1 bg-[#53bdeb] hover:bg-[#6ec9ef] text-[#111b21] py-3 px-4 rounded-xl flex items-center justify-center gap-2 transition-colors font-medium"
                  >
                    <Video className="w-5 h-5" />
                    <span>Video</span>
                  </button>
                </div>
              </div>

              <button
                onClick={() => setShowCallOptions(false)}
                className="w-full py-2 text-[#8696a0] hover:text-white transition-colors"
              >
                Cancel
              </button>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Incoming Call Overlay */}
      <AnimatePresence>
        {callState === "ringing" && incomingCall && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-[#111b21] flex flex-col items-center justify-center"
          >
            <div className="text-center">
              <div className="w-24 h-24 rounded-full bg-[#2a3942] flex items-center justify-center mx-auto mb-6">
                <PhoneIncoming className="w-12 h-12 text-[#00a884] animate-pulse" />
              </div>
              <h2 className="text-2xl font-semibold text-white mb-2">{incomingCall.from}</h2>
              <p className="text-[#8696a0] mb-2">
                Incoming {incomingCall.type} call
              </p>
              <p className={`text-sm mb-8 ${incomingCall.mode === "ai-translated" ? "text-[#53bdeb]" : "text-[#8696a0]"}`}>
                {incomingCall.mode === "ai-translated" ? "🌐 AI Translation Enabled" : "📞 Direct Call"}
              </p>
              <div className="flex items-center justify-center gap-8">
                <button
                  onClick={rejectCall}
                  className="w-16 h-16 rounded-full bg-red-500 flex items-center justify-center hover:bg-red-600 transition-colors"
                >
                  <PhoneOff className="w-8 h-8 text-white" />
                </button>
                <button
                  onClick={acceptCall}
                  className="w-16 h-16 rounded-full bg-[#00a884] flex items-center justify-center hover:bg-[#06cf9c] transition-colors animate-pulse"
                >
                  {incomingCall.type === "video" ? (
                    <Video className="w-8 h-8 text-white" />
                  ) : (
                    <Phone className="w-8 h-8 text-white" />
                  )}
                </button>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Active Call Overlay */}
      <AnimatePresence>
        {(callState === "calling" || callState === "in-call") && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-[#111b21] flex flex-col"
          >
            {/* Call Header */}
            <div className="p-4 text-center">
              <p className="text-[#8696a0] text-sm">
                {callState === "calling" ? "Calling..." : formatDuration(callDuration)}
              </p>
              <h2 className="text-xl font-semibold text-white">{targetName}</h2>
              <p className="text-[#8696a0] text-sm">
                {callType === "video" ? "Video call" : "Voice call"}
              </p>
              <p className={`text-sm mt-1 ${callMode === "ai-translated" ? "text-[#53bdeb]" : "text-[#8696a0]"}`}>
                {callMode === "ai-translated" ? "🌐 AI Translation Active" : "📞 Direct Call"}
              </p>
            </div>

            {/* Video Area */}
            <div className="flex-1 relative">
              {callType === "video" ? (
                <>
                  <video
                    ref={remoteVideoRef}
                    autoPlay
                    playsInline
                    className="absolute inset-0 w-full h-full object-cover bg-[#0b141a]"
                  />
                  <div className="absolute top-4 left-4 bg-black/50 text-white text-sm px-3 py-1 rounded-lg flex items-center gap-2">
                    <span className="w-2 h-2 bg-green-500 rounded-full animate-pulse" />
                    {targetName}
                    {callMode === "ai-translated" && <span className="text-[#53bdeb]">🌐</span>}
                  </div>
                  <div className="absolute bottom-24 right-4 w-36 h-48 sm:w-40 sm:h-52 rounded-2xl overflow-hidden shadow-lg border-2 border-white/30">
                    <video
                      ref={localVideoRef}
                      autoPlay
                      muted
                      playsInline
                      className={`w-full h-full object-cover bg-[#202c33] ${isVideoOff ? "hidden" : ""}`}
                    />
                    {isVideoOff && (
                      <div className="w-full h-full bg-[#202c33] flex items-center justify-center">
                        <VideoOff className="w-8 h-8 text-[#8696a0]" />
                      </div>
                    )}
                    <div className="absolute bottom-2 left-2 bg-black/50 text-white text-xs px-2 py-1 rounded">
                      You
                    </div>
                  </div>
                </>
              ) : (
                <div className="absolute inset-0 flex items-center justify-center">
                  <div className="flex flex-col sm:flex-row items-center gap-8">
                    <div className="text-center">
                      <div className="w-28 h-28 sm:w-32 sm:h-32 rounded-full bg-[#2a3942] flex items-center justify-center mx-auto mb-3 border-4 border-[#00a884]">
                        <User className="w-12 h-12 text-white" />
                      </div>
                      <p className="text-white font-medium">{targetName}</p>
                      {callState === "in-call" && (
                        <div className="flex justify-center gap-1 mt-2">
                          <span className="w-2 h-2 bg-[#00a884] rounded-full animate-pulse" />
                          <span className="w-2 h-2 bg-[#00a884] rounded-full animate-pulse" style={{ animationDelay: "150ms" }} />
                          <span className="w-2 h-2 bg-[#00a884] rounded-full animate-pulse" style={{ animationDelay: "300ms" }} />
                        </div>
                      )}
                    </div>
                    {callMode === "ai-translated" && <span className="text-[#53bdeb] text-3xl">🌐</span>}
                    <div className="text-center">
                      <div className="w-24 h-24 sm:w-28 sm:h-28 rounded-full bg-[#3b4a54] flex items-center justify-center mx-auto mb-3 border-4 border-[#53bdeb]">
                        <span className="text-3xl text-white">You</span>
                      </div>
                      <p className="text-[#8696a0] font-medium">{MY_ID}</p>
                      {isMuted && <p className="text-red-400 text-xs mt-1">Muted</p>}
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Call Controls */}
            <div className="p-6 bg-gradient-to-t from-[#111b21] to-transparent">
              <div className="flex items-center justify-center gap-6">
                <button
                  onClick={toggleMute}
                  className={`w-14 h-14 rounded-full flex items-center justify-center transition-colors ${
                    isMuted ? "bg-white text-[#111b21]" : "bg-[#3b4a54]"
                  }`}
                >
                  {isMuted ? <MicOff className="w-6 h-6" /> : <Mic className="w-6 h-6 text-white" />}
                </button>
                {callType === "video" && (
                  <button
                    onClick={toggleVideo}
                    className={`w-14 h-14 rounded-full flex items-center justify-center transition-colors ${
                      isVideoOff ? "bg-white text-[#111b21]" : "bg-[#3b4a54]"
                    }`}
                  >
                    {isVideoOff ? <VideoOff className="w-6 h-6" /> : <Video className="w-6 h-6 text-white" />}
                  </button>
                )}
                <button
                  onClick={() => setIsSpeakerOn(!isSpeakerOn)}
                  className={`w-14 h-14 rounded-full flex items-center justify-center transition-colors ${
                    !isSpeakerOn ? "bg-white text-[#111b21]" : "bg-[#3b4a54]"
                  }`}
                >
                  {isSpeakerOn ? <Volume2 className="w-6 h-6 text-white" /> : <VolumeX className="w-6 h-6" />}
                </button>
                <button
                  onClick={endCall}
                  className="w-14 h-14 rounded-full bg-red-500 flex items-center justify-center hover:bg-red-600 transition-colors"
                >
                  <PhoneOff className="w-6 h-6 text-white" />
                </button>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Header */}
      <header className="bg-[#202c33] px-4 py-2 flex items-center gap-3 shadow-sm z-10">
        <button
          onClick={() => window.history.back()}
          className="text-[#aebac1] hover:text-white p-1"
        >
          <ArrowLeft className="w-6 h-6" />
        </button>

        <div className="w-10 h-10 rounded-full bg-gradient-to-br from-[#00a884] to-[#00d4aa] flex items-center justify-center">
          {chatMode === "ai" ? (
            <Bot className="w-5 h-5 text-white" />
          ) : (
            <User className="w-5 h-5 text-white" />
          )}
        </div>

        <div className="flex-1 min-w-0">
          <h1 className="text-white font-medium truncate">
            {chatMode === "ai" ? "AI Assistant" : targetName}
          </h1>
          <p className="text-[#8696a0] text-xs truncate">
            {chatMode === "ai"
              ? "Multilingual AI Assistant"
              : (wsConnected ? (peerOnline ? "online" : "offline") : "connecting...")}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => setShowCallOptions(true)}
            disabled={callState !== "idle"}
            className="text-[#aebac1] hover:text-white p-2 disabled:opacity-50"
            title="Start a call"
          >
            <Phone className="w-5 h-5" />
          </button>

          <div className="relative">
            <button
              onClick={() => setShowMenu(!showMenu)}
              className="text-[#aebac1] hover:text-white p-2"
            >
              <MoreVertical className="w-5 h-5" />
            </button>

            {showMenu && (
              <div className="absolute right-0 top-full mt-1 bg-[#233138] rounded-md shadow-lg py-2 min-w-[180px] z-50">
                <button
                  onClick={exportAsPDF}
                  className="w-full px-4 py-2 text-left text-[#d1d7db] hover:bg-[#182229] text-sm"
                >
                  Export as PDF
                </button>
                <button
                  onClick={handleClearChat}
                  className="w-full px-4 py-2 text-left text-red-400 hover:bg-[#182229] text-sm"
                >
                  Clear chat
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Chat Mode Toggle */}
      <div className="bg-[#202c33] px-4 py-2 flex justify-center gap-2 border-b border-[#2a3942]">
        <button
          onClick={() => setChatMode("direct")}
          className={`flex items-center gap-2 px-4 py-2 rounded-full text-sm transition-colors ${
            chatMode === "direct"
              ? "bg-[#00a884] text-white"
              : "bg-[#2a3942] text-[#8696a0] hover:text-white"
          }`}
        >
          <Users className="w-4 h-4" />
          Direct Chat
        </button>
        <button
          onClick={() => setChatMode("ai")}
          className={`flex items-center gap-2 px-4 py-2 rounded-full text-sm transition-colors ${
            chatMode === "ai"
              ? "bg-[#53bdeb] text-[#111b21]"
              : "bg-[#2a3942] text-[#8696a0] hover:text-white"
          }`}
        >
          <Bot className="w-4 h-4" />
          AI Chat
        </button>
      </div>

      {/* Chat Messages */}
      <main
        className="flex-1 overflow-y-auto px-4 py-2"
        style={{
          backgroundImage: `url("data:image/svg+xml,%3Csvg width='60' height='60' viewBox='0 0 60 60' xmlns='http://www.w3.org/2000/svg'%3E%3Cg fill='none' fill-rule='evenodd'%3E%3Cg fill='%23182229' fill-opacity='0.4'%3E%3Cpath d='M36 34v-4h-2v4h-4v2h4v4h2v-4h4v-2h-4zm0-30V0h-2v4h-4v2h4v4h2V6h4V4h-4zM6 34v-4H4v4H0v2h4v4h2v-4h4v-2H6zM6 4V0H4v4H0v2h4v4h2V6h4V4H6z'/%3E%3C/g%3E%3C/g%3E%3C/svg%3E")`,
          backgroundColor: "#0b141a",
        }}
        onClick={() => {
          setSelectedMessage(null);
          setShowMenu(false);
          setShowCallOptions(false);
        }}
      >
        <div className="max-w-3xl mx-auto space-y-1">
          {/* Empty state */}
          {messages.length === 0 && (
            <div className="flex flex-col items-center justify-center h-full py-20">
              <div className={`w-20 h-20 rounded-full flex items-center justify-center mb-4 ${
                chatMode === "ai" ? "bg-[#53bdeb]/20" : "bg-[#00a884]/20"
              }`}>
                {chatMode === "ai" ? (
                  <Bot className="w-10 h-10 text-[#53bdeb]" />
                ) : (
                  <MessageCircle className="w-10 h-10 text-[#00a884]" />
                )}
              </div>
              <h3 className="text-white text-lg font-medium mb-2">
                {chatMode === "ai" ? "AI Assistant" : `Chat with ${targetName}`}
              </h3>
              <p className="text-[#8696a0] text-sm text-center max-w-xs">
                {chatMode === "ai"
                  ? "Ask me anything! I can help in English, Urdu, Spanish, French, and German."
                  : "Send a message to start the conversation."}
              </p>
            </div>
          )}

          {Object.entries(groupedMessages).map(([date, msgs]) => (
            <div key={date}>
              <div className="flex justify-center my-3">
                <span className="bg-[#182229] text-[#8696a0] text-xs px-3 py-1 rounded-lg shadow">
                  {date}
                </span>
              </div>

              {msgs.map((msg) => (
                <motion.div
                  key={msg.id}
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  className={`flex mb-1 ${msg.isUser ? "justify-end" : "justify-start"}`}
                >
                  {msg.type === "call" ? (
                    <div className="bg-[#182229] text-[#8696a0] px-4 py-2 rounded-lg text-sm flex items-center gap-2">
                      {msg.callType === "video" ? <Video className="w-4 h-4" /> : <Phone className="w-4 h-4" />}
                      {msg.content.includes("AI Translated") && <span className="text-[#53bdeb]">🌐</span>}
                      <span>{msg.content}</span>
                      {msg.callDuration && msg.callDuration > 0 && (
                        <span className="text-xs">({formatDuration(msg.callDuration)})</span>
                      )}
                      <span className="text-[10px]">{formatTime(msg.timestamp)}</span>
                    </div>
                  ) : (
                    <div
                      onClick={(e) => {
                        e.stopPropagation();
                        setSelectedMessage(selectedMessage === msg.id ? null : msg.id);
                      }}
                      className={`relative max-w-[85%] sm:max-w-[65%] px-3 py-2 rounded-lg shadow cursor-pointer ${
                        msg.isUser
                          ? "bg-[#005c4b] text-white rounded-tr-none"
                          : msg.chatMode === "ai"
                          ? "bg-[#1e3a5f] text-[#e9edef] rounded-tl-none"
                          : "bg-[#202c33] text-[#e9edef] rounded-tl-none"
                      }`}
                    >
                      {/* Chat mode indicator */}
                      {!msg.isUser && (
                        <div className="flex items-center gap-1 mb-1">
                          {msg.chatMode === "ai" ? (
                            <Bot className="w-3 h-3 text-[#53bdeb]" />
                          ) : (
                            <User className="w-3 h-3 text-[#00a884]" />
                          )}
                          <span className={`text-[10px] ${msg.chatMode === "ai" ? "text-[#53bdeb]" : "text-[#00a884]"}`}>
                            {msg.chatMode === "ai" ? "AI" : targetName}
                          </span>
                        </div>
                      )}

                      <div
                        className={`absolute top-0 w-3 h-3 ${
                          msg.isUser
                            ? "right-0 -mr-2 border-t-[12px] border-t-[#005c4b] border-r-[12px] border-r-transparent"
                            : msg.chatMode === "ai"
                            ? "left-0 -ml-2 border-t-[12px] border-t-[#1e3a5f] border-l-[12px] border-l-transparent"
                            : "left-0 -ml-2 border-t-[12px] border-t-[#202c33] border-l-[12px] border-l-transparent"
                        }`}
                      />

                      <div className="prose prose-invert prose-sm max-w-none text-sm leading-relaxed">
                        <ReactMarkdown remarkPlugins={[remarkGfm]} rehypePlugins={[rehypeHighlight]}>
                          {msg.content}
                        </ReactMarkdown>
                      </div>

                      <div className="flex items-center justify-end gap-1 mt-1 -mb-1">
                        <span className="text-[10px] text-[#8696a0]">{formatTime(msg.timestamp)}</span>
                        {msg.isUser && renderStatusIcon(msg.status)}
                      </div>

                      <AnimatePresence>
                        {selectedMessage === msg.id && (
                          <motion.div
                            initial={{ opacity: 0, scale: 0.95 }}
                            animate={{ opacity: 1, scale: 1 }}
                            exit={{ opacity: 0, scale: 0.95 }}
                            className={`absolute top-full mt-1 bg-[#233138] rounded-lg shadow-lg py-1 z-50 ${
                              msg.isUser ? "right-0" : "left-0"
                            }`}
                            onClick={(e) => e.stopPropagation()}
                          >
                            <button
                              onClick={() => handleCopy(msg.content)}
                              className="flex items-center gap-3 px-4 py-2 text-[#d1d7db] hover:bg-[#182229] text-sm w-full"
                            >
                              <Copy className="w-4 h-4" /> Copy
                            </button>
                            {msg.isUser && (
                              <button
                                onClick={() => handleEditClick(msg)}
                                className="flex items-center gap-3 px-4 py-2 text-[#d1d7db] hover:bg-[#182229] text-sm w-full"
                              >
                                <Edit3 className="w-4 h-4" /> Edit
                              </button>
                            )}
                            <button
                              onClick={() => handleDeleteMessage(msg.id)}
                              className="flex items-center gap-3 px-4 py-2 text-red-400 hover:bg-[#182229] text-sm w-full"
                            >
                              <Trash2 className="w-4 h-4" /> Delete
                            </button>
                          </motion.div>
                        )}
                      </AnimatePresence>
                    </div>
                  )}
                </motion.div>
              ))}
            </div>
          ))}

          {isTyping && (
            <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="flex justify-start mb-1">
              <div className={`px-4 py-3 rounded-lg rounded-tl-none ${
                chatMode === "ai" ? "bg-[#1e3a5f]" : "bg-[#202c33]"
              } text-[#8696a0]`}>
                <div className="flex gap-1">
                  <span className="w-2 h-2 bg-[#8696a0] rounded-full animate-bounce" />
                  <span className="w-2 h-2 bg-[#8696a0] rounded-full animate-bounce" style={{ animationDelay: "150ms" }} />
                  <span className="w-2 h-2 bg-[#8696a0] rounded-full animate-bounce" style={{ animationDelay: "300ms" }} />
                </div>
              </div>
            </motion.div>
          )}

          <div ref={messagesEndRef} />
        </div>
      </main>

      {/* Edit Banner */}
      {editingMessageId && (
        <div className="bg-[#202c33] px-4 py-2 flex items-center gap-3 border-t border-[#2a3942]">
          <div className="w-1 h-10 bg-[#00a884] rounded-full" />
          <div className="flex-1">
            <p className="text-[#00a884] text-sm font-medium">Edit message</p>
            <p className="text-[#8696a0] text-sm truncate">{input}</p>
          </div>
          <button onClick={handleEditCancel} className="text-[#8696a0] p-2">
            <X className="w-5 h-5" />
          </button>
        </div>
      )}

      {/* Input Area */}
      <footer className="bg-[#202c33] px-4 py-3">
        <div className="max-w-3xl mx-auto flex items-center gap-2">
          <button className="text-[#8696a0] hover:text-[#aebac1] p-2">
            <Smile className="w-6 h-6" />
          </button>

          <div className="flex-1">
            <input
              type="text"
              value={input}
              onChange={(e) => {
                setInput(e.target.value);
                sendTypingIndicator(e.target.value.length > 0);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  handleSend();
                }
                if (e.key === "Escape") handleEditCancel();
              }}
              onBlur={() => sendTypingIndicator(false)}
              placeholder={chatMode === "ai" ? "Ask AI anything..." : `Message ${targetName}`}
              className="w-full bg-[#2a3942] text-white placeholder-[#8696a0] rounded-lg px-4 py-2.5 focus:outline-none text-sm"
            />
          </div>

          {input.trim() ? (
            <button
              onClick={handleSend}
              className="bg-[#00a884] hover:bg-[#06cf9c] text-white p-2.5 rounded-full transition-colors"
            >
              <Send className="w-5 h-5" />
            </button>
          ) : (
            <button
              onClick={isRecording ? stopVoiceInput : startVoiceInput}
              className={`p-2.5 rounded-full transition-colors ${
                isRecording ? "bg-red-500 hover:bg-red-600" : "bg-[#00a884] hover:bg-[#06cf9c]"
              } text-white`}
            >
              {isRecording ? <StopCircle className="w-5 h-5" /> : <Mic className="w-5 h-5" />}
            </button>
          )}

          {isSpeaking && (
            <button
              onClick={stopSpeaking}
              className="bg-yellow-500 hover:bg-yellow-600 text-white p-2.5 rounded-full"
            >
              <VolumeX className="w-5 h-5" />
            </button>
          )}
        </div>
      </footer>
    </div>
  );
}
