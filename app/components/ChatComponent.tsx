// "use client";
// import React, { useState } from "react";
// import ChatPage from "./ChatPage";

// export default function ChatComponent() {
//   const [showChat, setShowChat] = useState(false);

//   return (
//     <div className="min-h-screen flex flex-col items-center justify-center bg-gray-50 dark:bg-gray-900">
//       {!showChat ? (
//         <div className="text-center space-y-6">
//           <h1 className="text-3xl font-bold text-gray-800 dark:text-white">
//             🤖 Welcome to Gemini AI Assistant
//           </h1>
//           <p className="text-gray-600 dark:text-gray-300">
//             Chat, speak, or start a live video call with Gemini.
//           </p>
//           <button
//             onClick={() => setShowChat(true)}
//             className="bg-blue-600 hover:bg-blue-700 text-white px-6 py-3 rounded-xl shadow-md"
//           >
//             Start Chat
//           </button>
//         </div>
//       ) : (
//         <ChatPage />
//       )}
//     </div>
//   );
// }
