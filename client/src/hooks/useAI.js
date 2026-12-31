// ═══════════════════════════════════════════════════════════════
// useAI Hook — AI Assistant state with text and voice input
// ═══════════════════════════════════════════════════════════════
import { useState, useRef, useCallback, useEffect } from 'react';
import { aiApi } from '../utils/api.js';

const MAX_MESSAGE_LENGTH = 2000;

export function useAI(onMutation) {
  const [messages, setMessages] = useState([
    {
      role: 'bot',
      content: 'Hey! I\'m **Lee**, your AI task assistant. Try commands like:\n\n• "Add a task to submit ML assignment by Friday"\n• "Move the database project to urgent"\n• "Give me my weekly summary"\n• "What tasks are overdue?"\n\nI can also listen to your voice! 🎙️',
      type: 'conversation',
    },
  ]);
  const [isLoading, setIsLoading] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [voiceDraft, setVoiceDraft] = useState('');
  const recognitionRef = useRef(null);
  const finalTranscriptRef = useRef('');
  const latestTranscriptRef = useRef('');
  const silenceTimerRef = useRef(null);
  const hasSentVoiceRef = useRef(false);

  useEffect(() => {
    return () => {
      if (silenceTimerRef.current) {
        clearTimeout(silenceTimerRef.current);
      }
      if (recognitionRef.current) {
        try {
          recognitionRef.current.stop();
        } catch {
          // Ignore cleanup errors if recognition already stopped
        }
        recognitionRef.current = null;
      }
    };
  }, []);

  // ── Send a text message ──
  const sendMessage = useCallback(async (text) => {
    const trimmed = typeof text === 'string' ? text.trim() : '';
    if (!trimmed || isLoading) return;
    if (trimmed.length > MAX_MESSAGE_LENGTH) {
      setMessages((prev) => [
        ...prev,
        {
          role: 'bot',
          content: `Message is too long (${trimmed.length} chars). Please keep it under ${MAX_MESSAGE_LENGTH} characters.`,
          type: 'error',
        },
      ]);
      return;
    }

    const userMsg = { role: 'user', content: trimmed, type: 'user' };
    setMessages((prev) => [...prev, userMsg]);
    setIsLoading(true);

    try {
      const response = await aiApi.chat(trimmed);

      if (response.type === 'mutation') {
        const botMsg = {
          role: 'bot',
          content: response.message,
          type: 'mutation',
        };
        setMessages((prev) => [...prev, botMsg]);
        // Trigger task refresh in parent
        if (onMutation) onMutation();
      } else {
        const botMsg = {
          role: 'bot',
          content: response.message,
          type: 'conversation',
        };
        setMessages((prev) => [...prev, botMsg]);
      }
    } catch (err) {
      const errorMsg = {
        role: 'bot',
        content: `Sorry, I encountered an error: ${err.message}. Please try again.`,
        type: 'error',
      };
      setMessages((prev) => [...prev, errorMsg]);
    } finally {
      setIsLoading(false);
    }
  }, [isLoading, onMutation]);

  // ── Voice Input using Web Speech API (Continuous, Single-Send) ──
  const startVoiceInput = useCallback(() => {
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;

    if (!SpeechRecognition) {
      setMessages((prev) => [
        ...prev,
        {
          role: 'bot',
          content: '🎙️ Voice input is not supported in this browser. Please use Chrome, Edge, or Safari.',
          type: 'conversation',
        },
      ]);
      return;
    }

    if (isRecording) {
      if (silenceTimerRef.current) {
        clearTimeout(silenceTimerRef.current);
        silenceTimerRef.current = null;
      }
      if (recognitionRef.current) {
        recognitionRef.current.stop();
      }
      return;
    }

    const recognition = new SpeechRecognition();
    recognition.lang = 'en-IN';
    recognition.interimResults = true;
    recognition.maxAlternatives = 1;
    recognition.continuous = true;

    finalTranscriptRef.current = '';
    latestTranscriptRef.current = '';
    hasSentVoiceRef.current = false;
    setVoiceDraft('');

    const flushAndSend = () => {
      if (hasSentVoiceRef.current) return;
      const fullText = (latestTranscriptRef.current || finalTranscriptRef.current).trim();
      if (fullText) {
        hasSentVoiceRef.current = true;
        finalTranscriptRef.current = '';
        latestTranscriptRef.current = '';
        setVoiceDraft('');
        sendMessage(fullText);
      } else {
        setVoiceDraft('');
      }
    };

    recognition.onstart = () => setIsRecording(true);

    recognition.onresult = (event) => {
      let interim = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        const piece = result[0]?.transcript || '';
        if (result.isFinal) {
          finalTranscriptRef.current = `${finalTranscriptRef.current} ${piece}`.trim();
        } else {
          interim += piece;
        }
      }

      const combined = `${finalTranscriptRef.current} ${interim}`.trim();
      latestTranscriptRef.current = combined;
      setVoiceDraft(combined);

      // Reset silence timer: auto-stop & send after 1.8s of silence once speech is captured
      if (silenceTimerRef.current) clearTimeout(silenceTimerRef.current);
      silenceTimerRef.current = setTimeout(() => {
        if (recognitionRef.current) {
          try {
            recognitionRef.current.stop();
          } catch {
            // Ignore if already stopped
          }
        }
      }, 1800);
    };

    recognition.onerror = (event) => {
      console.error('Speech recognition error:', event.error);
      if (silenceTimerRef.current) {
        clearTimeout(silenceTimerRef.current);
        silenceTimerRef.current = null;
      }
      setIsRecording(false);
      setVoiceDraft('');
      if (event.error !== 'aborted' && event.error !== 'no-speech') {
        setMessages((prev) => [
          ...prev,
          {
            role: 'bot',
            content: `🎙️ Voice recognition error: ${event.error}. Please try again.`,
            type: 'conversation',
          },
        ]);
      }
    };

    recognition.onend = () => {
      if (silenceTimerRef.current) {
        clearTimeout(silenceTimerRef.current);
        silenceTimerRef.current = null;
      }
      setIsRecording(false);
      flushAndSend();
    };

    recognitionRef.current = recognition;
    recognition.start();
  }, [isRecording, sendMessage]);

  // ── Clear messages ──
  const clearMessages = useCallback(() => {
    setMessages([
      {
        role: 'bot',
        content: 'Chat cleared! How can I help you? 😊',
        type: 'conversation',
      },
    ]);
  }, []);

  return {
    messages,
    isLoading,
    isRecording,
    voiceDraft,
    sendMessage,
    startVoiceInput,
    clearMessages,
  };
}
