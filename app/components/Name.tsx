"use client";

import Link from "next/link";
import React, { useState, useEffect } from "react";
import { Menu, X, Phone, Sparkles } from "lucide-react";

const Name = () => {
  const [isOpen, setIsOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    const handleScroll = () => {
      setScrolled(window.scrollY > 20);
    };
    window.addEventListener("scroll", handleScroll);
    return () => window.removeEventListener("scroll", handleScroll);
  }, []);

  return (
    <header
      className={`fixed top-0 left-0 right-0 z-50 transition-all duration-300 ${
        scrolled
          ? "bg-[#111b21]/95 backdrop-blur-md shadow-lg"
          : "bg-transparent"
      }`}
    >
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex items-center justify-between h-16 sm:h-20">
          {/* Logo */}
          <Link href="/" className="flex items-center gap-2 group">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-[#00a884] to-[#00d4aa] flex items-center justify-center shadow-lg group-hover:shadow-[#00a884]/25 transition-shadow">
              <Phone className="w-5 h-5 text-white" />
            </div>
            <span className="text-xl font-bold text-white hidden sm:block">
              VoiceAI
            </span>
          </Link>

          {/* Desktop Navigation */}
          <nav className="hidden md:flex items-center gap-8">
            <a
              href="#features"
              className="text-[#aebac1] hover:text-white transition-colors text-sm font-medium"
            >
              Features
            </a>
            <a
              href="#how-it-works"
              className="text-[#aebac1] hover:text-white transition-colors text-sm font-medium"
            >
              How it Works
            </a>
            <a
              href="#languages"
              className="text-[#aebac1] hover:text-white transition-colors text-sm font-medium"
            >
              Languages
            </a>
          </nav>

          {/* Desktop CTA */}
          <div className="hidden md:flex items-center gap-3">
            <Link
              href="/chat"
              className="px-5 py-2.5 bg-gradient-to-r from-[#00a884] to-[#00d4aa] text-white font-medium rounded-full hover:shadow-lg hover:shadow-[#00a884]/25 transition-all flex items-center gap-2"
            >
              <Sparkles className="w-4 h-4" />
              Try Demo
            </Link>
          </div>

          {/* Mobile Menu Toggle */}
          <button
            onClick={() => setIsOpen(!isOpen)}
            className="md:hidden p-2 text-[#aebac1] hover:text-white"
            aria-label="Toggle menu"
          >
            {isOpen ? <X size={24} /> : <Menu size={24} />}
          </button>
        </div>
      </div>

      {/* Mobile Menu */}
      {isOpen && (
        <div className="md:hidden bg-[#1f2c33] border-t border-[#2a3942]">
          <div className="px-4 py-4 space-y-3">
            <a
              href="#features"
              onClick={() => setIsOpen(false)}
              className="block text-[#aebac1] hover:text-white py-2 text-sm font-medium"
            >
              Features
            </a>
            <a
              href="#how-it-works"
              onClick={() => setIsOpen(false)}
              className="block text-[#aebac1] hover:text-white py-2 text-sm font-medium"
            >
              How it Works
            </a>
            <a
              href="#languages"
              onClick={() => setIsOpen(false)}
              className="block text-[#aebac1] hover:text-white py-2 text-sm font-medium"
            >
              Languages
            </a>
            <Link
              href="/chat"
              className="block w-full px-5 py-3 bg-gradient-to-r from-[#00a884] to-[#00d4aa] text-white font-medium rounded-full text-center"
            >
              Try Demo
            </Link>
          </div>
        </div>
      )}
    </header>
  );
};

export default Name;
