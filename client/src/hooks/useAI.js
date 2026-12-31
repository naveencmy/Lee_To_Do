// ═══════════════════════════════════════════════════════════════
// useAI Hook — AI Assistant state with text and voice input
// ═══════════════════════════════════════════════════════════════
import { useState, useRef, useCallback, useEffect } from 'react';
import { aiApi } from '../utils/api.js';

const MAX_MESSAGE_LENGTH = 2000;

export function useAI(onMutation, onTranscriptReady) {
  const [messages, setMessages] = useState([
    {
      role: 'bot',
      content: 'Hey! I\'m **Lee**, your AI task assistant. Try commands like:\n\n• "Add a task to submit ML assignment by Friday"\n• "Move the database project to urgent"\n• "Give me my weekly summary"\n• "What tasks are overdue?"\n\nI can also listen to your voice! 🎙️',
      type: 'conversation',
    },
  ]);
  const [isLoading, setIsLoading] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const recognitionRef = useRef(null);
  const finalTranscriptRef = useRef('');
  const latestTranscriptRef = useRef('');
  const isManualStopRef = useRef(false);
  const onTranscriptReadyRef = useRef(onTranscriptReady);

  useEffect(() => {
    onTranscriptReadyRef.current = onTranscriptReady;
  }, [onTranscriptReady]);

  useEffect(() => {
    return () => {
      isManualStopRef.current = true;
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

  // ── Voice Input using Web Speech API (Record -> Click Stop -> Transcribe to Input) ──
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

    // Stop recording when user clicks the button again, then emit transcript to input
    if (isRecording) {
      isManualStopRef.current = true;
      if (recognitionRef.current) {
        try {
          recognitionRef.current.stop();
        } catch {
          // Ignore if already stopped
        }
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
    isManualStopRef.current = false;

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

      latestTranscriptRef.current = `${finalTranscriptRef.current} ${interim}`.trim();
    };

    recognition.onerror = (event) => {
      console.error('Speech recognition error:', event.error);
      if (event.error === 'no-speech' && !isManualStopRef.current) {
        return;
      }
      isManualStopRef.current = true;
      setIsRecording(false);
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
      // Keep listening across browser pauses until user explicitly clicks stop
      if (!isManualStopRef.current) {
        try {
          recognition.start();
          return;
        } catch {
          // Fall through to finalize if restart fails
        }
      }

      setIsRecording(false);
      const transcript = (latestTranscriptRef.current || finalTranscriptRef.current).trim();
      finalTranscriptRef.current = '';
      latestTranscriptRef.current = '';

      if (transcript && onTranscriptReadyRef.current) {
        onTranscriptReadyRef.current(transcript);
      }
    };

    recognitionRef.current = recognition;
    recognition.start();
  }, [isRecording]);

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
    sendMessage,
    startVoiceInput,
    clearMessages,
  };
}
