"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  Mic, Send, StopCircle, Copy, Edit, Download, Trash,
  Video, VideoOff,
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
  timestamp: string;
}

const REMOTE_BACKEND = "sabine-mustiest-scornedly.ngrok-free.dev";
const DEFAULT_HOST = "192.168.0.117:8009";
const nowISO = () => new Date().toISOString();

export default function ChatPage() {
  const [input, setInput] = useState("");
  const [messages, setMessages] = useState<Message[]>([]);
  const [isTyping, setIsTyping] = useState(false);
  const [isDark, setIsDark] = useState(false);
  const [showVideo, setShowVideo] = useState(false);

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
    getUrlParam("user") || "user_Amna"
  );
  const [TARGET_ID, setTARGET_ID] = useState<string>(
    getUrlParam("target") || "user_Muhammad_Javaid"
  );

  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const wsRef = useRef<WebSocket | null>(null);

  const [connected, setConnected] = useState(false);
  const [isStarting, setIsStarting] = useState(false);
  const [signalLog, setSignalLog] = useState<string[]>([]);

  const pushSignalLog = (line: string) => {
    console.log(line);
    setSignalLog((s) => [...s.slice(-60), `${new Date().toLocaleTimeString()} - ${line}`]);
  };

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
      host.startsWith("https") ||
      host.includes("ngrok") ||
      window.location.protocol === "https:";
    const scheme = useSecure ? "wss" : "ws";
    return `${scheme}://${host.replace(/^https?:\/\//, "").replace(/\/$/, "")}/webrtc/${MY_ID}`;
  };

  const BACKEND_URL = getBackendUrl();

  const stopCall = () => {
    pushSignalLog("Stopping call...");
    if (pcRef.current) pcRef.current.close();
    if (wsRef.current) wsRef.current.close();
    if (localVideoRef.current?.srcObject)
      (localVideoRef.current.srcObject as MediaStream)
        .getTracks()
        .forEach((t) => t.stop());
    if (remoteVideoRef.current?.srcObject)
      (remoteVideoRef.current.srcObject as MediaStream)
        .getTracks()
        .forEach((t) => t.stop());
    setConnected(false);
  };

  const startCall = async () => {
    setIsStarting(true);
    pushSignalLog(`Connecting as ${MY_ID}...`);

    const pc = new RTCPeerConnection({
      iceServers: [{ urls: "stun:stun.l.google.com:19302" }],
    });
    pcRef.current = pc;

    const remoteStream = new MediaStream();
    if (remoteVideoRef.current) remoteVideoRef.current.srcObject = remoteStream;
    pc.ontrack = (event) => {
      pushSignalLog(`ontrack: ${event.track.kind}`);
      remoteStream.addTrack(event.track);
    };

    pc.onconnectionstatechange = () => {
      const s = pc.connectionState;
      setConnected(s === "connected");
      pushSignalLog(`Connection state: ${s}`);
    };

    pc.onicecandidate = (ev) => {
      const cand = ev.candidate;
      if (cand && wsRef.current?.readyState === WebSocket.OPEN) {
        wsRef.current.send(
          JSON.stringify({ type: "candidate", candidate: cand, target_id: TARGET_ID })
        );
      }
    };

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: true,
        audio: { echoCancellation: true, noiseSuppression: true },
      });
      if (localVideoRef.current) localVideoRef.current.srcObject = stream;
      stream.getTracks().forEach((t) => pc.addTrack(t, stream));
      pushSignalLog("Local stream ready ✅");
    } catch (err) {
      pushSignalLog("Error: Cannot access camera/mic.");
      setIsStarting(false);
      return;
    }

    const ws = new WebSocket(BACKEND_URL);
    wsRef.current = ws;

    ws.onopen = () => {
      pushSignalLog("WebSocket connected ✅");
      ws.send(JSON.stringify({ type: "register", user_id: MY_ID }));
    };

    ws.onmessage = async (ev) => {
  const data = JSON.parse(ev.data);
  pushSignalLog(`WS message: ${data.type}`);

  // ✅ When AI sends back synthesized voice
  if (data.type === "tts_audio") {
    try {
      const audio = new Audio(`data:${data.format};base64,${data.audio_b64}`);
      audio.play();
      pushSignalLog(`🔊 Playing AI TTS reply (${data.lang.toUpperCase()})`);
    } catch (err) {
      pushSignalLog("⚠️ Failed to play TTS audio");
      console.error("TTS playback error:", err);
    }
    return; // stop further handling
  }

  if (data.type === "offer" && data.sdp) {
    pushSignalLog("Received offer — creating answer...");
    try {
      await pc.setRemoteDescription({ type: "offer", sdp: data.sdp });
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      ws.send(
        JSON.stringify({
          type: "answer",
          sdp: answer.sdp,
          target_id: TARGET_ID,
        })
      );
      pushSignalLog("Answer sent ✅");
    } catch (err) {
      console.error("Answer creation failed:", err);
    }
  }

  if (data.type === "candidate" && data.candidate) {
    try {
      await pc.addIceCandidate(data.candidate);
      pushSignalLog("Added ICE candidate");
    } catch (err) {
      pushSignalLog("Failed to add candidate");
    }
  }
};

    ws.onclose = () => {
      pushSignalLog("WebSocket closed ❌");
      setConnected(false);
    };

    ws.onerror = () => pushSignalLog("WebSocket error ❌");
    setIsStarting(false);
  };

  useEffect(() => {
    startCall();
    return () => stopCall();
  }, [MY_ID, TARGET_ID]);

  const toggleVideo = () => setShowVideo((s) => !s);

  return (
    <div className="min-h-screen flex flex-col bg-gradient-to-br from-gray-100 to-gray-300 dark:from-gray-900 dark:to-gray-800">
      <header className="flex flex-wrap items-center justify-between gap-2 p-4 border-b bg-white dark:bg-gray-900 shadow flex-shrink-0 w-full">
        <h1 className="text-lg sm:text-2xl font-bold">🎥 Receiver: user_Amna</h1>
        <div className="flex gap-3">
          <button
            onClick={toggleVideo}
            className="text-gray-500 dark:text-gray-300 text-sm flex items-center gap-2"
          >
            {showVideo ? <><VideoOff /> Close Video</> : <><Video /> Open Video</>}
          </button>
          <button
            onClick={() => setIsDark(!isDark)}
            className="text-gray-500 dark:text-gray-300 text-sm"
          >
            {isDark ? "☀️ Light" : "🌙 Dark"}
          </button>
        </div>
      </header>

      <main className="flex-1 overflow-y-auto p-2 sm:p-4 space-y-4 max-w-3xl w-full mx-auto">
        {showVideo && (
          <div className="bg-white dark:bg-gray-800 p-3 rounded-xl shadow">
            <div className="flex items-center justify-between mb-3">
              <h3 className="font-medium">Video Chat (Receiver)</h3>
              {connected ? (
                <button onClick={stopCall} className="px-3 py-1 bg-red-500 text-white rounded">
                  Disconnect
                </button>
              ) : (
                <button onClick={startCall} className="px-3 py-1 bg-blue-600 text-white rounded">
                  Start
                </button>
              )}
            </div>

            <div className="flex gap-3">
              <video ref={localVideoRef} autoPlay muted playsInline className="w-40 h-32 bg-black rounded" />
              <video ref={remoteVideoRef} autoPlay playsInline className="w-40 h-32 bg-black rounded" />
            </div>

            <div className="mt-3 text-xs text-gray-500">
              <div>Backend: {BACKEND_URL}</div>
              <div>Connected: {connected ? "✅" : "❌"}</div>
            </div>

            <div className="mt-3 p-2 bg-gray-50 dark:bg-gray-700 rounded h-36 overflow-y-auto text-sm">
              {signalLog.map((s, i) => (
                <div key={i} className="text-xs">{s}</div>
              ))}
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
