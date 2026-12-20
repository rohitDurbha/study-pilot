'use client';

import React, { useCallback, useEffect, useMemo, useState, useRef } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Menu, ChevronsRight } from 'lucide-react';
import { spring, softSpring } from '@/app/ui/motion';
import Sidebar, { SavedSource } from '@/app/ui/sidebar/sidebar';
import { SectionInfo } from '@/app/ui/sidebar/section-progress';
import { advanceSection } from '@/app/lib/section-progress';
import StudioPanel from '@/app/ui/studio-panel/studio-panel';
import UploadSourcesModal from '@/app/ui/modal/upload-source-modal';
import MainDisplay from '@/app/ui/main-display/main-display';
import AgentCard from '@/app/ui/agent/agent-card';
import AgentChat from '@/app/ui/agent/agent-chat';
import BreakScreen from '@/app/ui/break-screen';
import SessionReport from '@/app/ui/session/session-report';
import { predictFocus, ActivityTracker } from '@/app/lib/focus-detection';
import { AdaptiveStateMachine, STATE_TO_CONTENT_TYPE } from '@/app/lib/adaptive-engine';
import { describeTimeline, type TimelineView } from '@/app/lib/session-report';
import { focusPrompt, replyForAction } from '@/app/lib/adaptive-engine/focus-prompts';
import { FocusModel, expectedReadingMs, wordCount, type FocusReadout } from '@/app/lib/focus-detection/focus-model';
import {
  BaselineCollector,
  cameraCalibration,
  forgetBaseline,
  hasAnyPart,
  mergeBaseline,
  needsCalibration,
  readBaseline,
  writeBaseline,
  type FocusBaseline,
} from '@/app/lib/focus-detection/focus-baseline';
import type { FocusSignals } from '@/app/lib/focus-detection';
import { BackendError } from '@/app/services/backend-error';
import { sendFile, UploadError } from '@/app/services/send-file';
import { BACKEND_API_URL } from '@/app/lib/constants';
import type { ContentData, KnowledgeGraph, StudySection, TextData, UploadReply } from '@/app/lib/api-types';
import {
  generateFlashcards,
  generateQuiz,
  generateMindmap,
  generateMiniGame,
} from '@/app/services/contentService';
import {
  createSession,
  listDocuments,
  getSections,
  updateSectionProgress,
  restoreDocument,
  deleteDocument,
  sessionTransport,
} from '@/app/services/sessionService';
import { SessionRecorder, type SessionSummary } from '@/app/lib/session-recorder';
import {
  FocusReminders,
  readReminderPref,
  shouldOfferReminders,
  writeReminderPref,
} from '@/app/lib/focus-reminders';
import {
  browserReminderEnvironment,
  notificationPermission,
  requestNotificationPermission,
} from '@/app/lib/browser-reminders';
import {
  browserStore,
  cachedDocument,
  forgetDocument,
  missingFromServer,
  readCache,
  recordProgress,
  rememberDocument,
  toCachedDocument,
} from '@/app/lib/document-cache';
import {
  agentWelcome,
  agentFocusDrop,
  agentDistractionReturn,
  agentRecap,
} from '@/app/services/agentService';
import { welcomeBackMessage } from '@/app/lib/welcome-back';
import { explainMessage, type ExplainMode } from '@/app/lib/explain';
import { DEFAULT_AUDIENCE, readAudience, writeAudience, type Audience } from '@/app/lib/study-kinds';

/**
 * Run a call for a document, and when it fails because this backend instance
 * no longer has the document, store it again from the browser's copy and try
 * once more. Without durable storage each instance keeps its own data. A
 * material deleted elsewhere is not stored again, so the first error stands.
 */
async function withStoredDocument<T>(docId: string, call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (err) {
    const cached = cachedDocument(browserStore(), docId);
    if (!cached) throw err;
    if ((await restoreDocument(cached)).deleted) throw err;
    return call();
  }
}

/** What the reading view shows of a section. */
/** How far down a scrolling element is, 0 to 1, or null when it fits without scrolling. */
function scrollProgress(el: HTMLElement): number | null {
  const room = el.scrollHeight - el.clientHeight;
  return room > 8 ? el.scrollTop / room : null;
}

function readingData({ title, content, key_ideas, visuals }: StudySection): TextData {
  return { title, content, key_ideas, visuals };
}

function saveProgress(docId: string, sectionId: string, status: string, quizScore?: number) {
  return withStoredDocument(docId, () => updateSectionProgress(docId, sectionId, status, quizScore));
}

function startSession(docId: string) {
  return withStoredDocument(docId, () => createSession(docId));
}

/** Restore every document the browser kept that the backend no longer lists. */
async function restoreLostDocuments(serverIds: string[]): Promise<number> {
  let restored = 0;
  // The backend lists documents newest first by the time they were stored,
  // so restore the oldest first to keep the browser's order.
  for (const doc of missingFromServer(readCache(browserStore()), serverIds).reverse()) {
    try {
      if ((await restoreDocument(doc)).restored) restored += 1;
    } catch (err) {
      console.error(`Failed to restore ${doc.filename}:`, err);
    }
  }
  return restored;
}

function MiniCameraPreview() {
  const miniVideoRef = useRef<HTMLVideoElement>(null);
  const hasConnected = useRef(false);

  useEffect(() => {
    if (hasConnected.current) return;

    const connect = () => {
      const mainVideo = document.querySelector('.studio-video') as HTMLVideoElement;
      if (mainVideo?.srcObject && miniVideoRef.current) {
        miniVideoRef.current.srcObject = mainVideo.srcObject;
        hasConnected.current = true;
      }
    };

    // Try immediately, then retry after a short delay
    connect();
    const timer = setTimeout(connect, 500);
    return () => clearTimeout(timer);
  }, []);

  return (
    <video
      ref={miniVideoRef}
      autoPlay
      muted
      playsInline
      className="h-full w-full -scale-x-100 object-cover"
    />
  );
}

interface AgentMessage {
  message: string;
  buttons: { label: string; action: string; section_id?: string; content_type?: string }[];
}

export default function Dashboard() {
  const [showModal, setShowModal] = useState(false);
  const [sources, setSources] = useState<SavedSource[]>([]);
  const [sections, setSections] = useState<SectionInfo[]>([]);
  const [currentSectionId, setCurrentSectionId] = useState<string | null>(null);
  const [currentSectionTitle, setCurrentSectionTitle] = useState('');
  const [currentData, setCurrentData] = useState<ContentData | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [contentLoaded, setContentLoaded] = useState(false);
  const [showStudio, setShowStudio] = useState(false);
  const [isAbsent, setIsAbsent] = useState(false);
  const [isOnBreak, setIsOnBreak] = useState(false);
  const [studioMinimized, setStudioMinimized] = useState(false);
  const [agentMessage, setAgentMessage] = useState<AgentMessage | null>(null);
  const [railOpen, setRailOpen] = useState(false);
  const [isWide, setIsWide] = useState(true);

  useEffect(() => {
    const query = window.matchMedia('(min-width: 768px)');
    const update = () => setIsWide(query.matches);
    update();
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);

  const [documentId, setDocumentIdState] = useState<string | null>(null);
  // loadSection runs right after a document is picked or uploaded, before React
  // has re-rendered with the new id, so it reads the id from this ref. Reading
  // the state there sent progress for a fresh upload to the previous document.
  const documentIdRef = useRef<string | null>(null);
  const setDocumentId = useCallback((id: string | null) => {
    documentIdRef.current = id;
    setDocumentIdState(id);
  }, []);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const recorderRef = useRef<SessionRecorder | null>(null);
  if (!recorderRef.current) recorderRef.current = new SessionRecorder(sessionTransport);
  const sessionDocRef = useRef<string | null>(null);

  /**
   * End the running study session (its report is kept on the backend) and
   * start one for this document. A slower reply for a document the student
   * has already left is ended straight away instead of being recorded.
   */
  const openSession = useCallback((docId: string | null) => {
    const recorder = recorderRef.current!;
    void recorder.finish();
    sessionDocRef.current = docId;
    setSessionId(null);
    if (!docId) return;
    startSession(docId)
      .then((r) => {
        if (sessionDocRef.current !== docId) {
          void sessionTransport.end(r.id).catch(() => {});
          return;
        }
        recorder.start(r.id, 'text');
        setSessionId(r.id);
      })
      .catch(() => {});
  }, []);
  const [currentContentType, setCurrentContentType] = useState('text');
  const [focusScore, setFocusScore] = useState(0);

  const summaryTextRef = useRef('');
  const sectionsDataRef = useRef<StudySection[]>([]);
  // Every focus decision (a check-in, a switch or a break) comes from this one
  // machine, which keeps the cooldowns and learns which switch helps.
  const focusMachineRef = useRef<AdaptiveStateMachine | null>(null);
  if (!focusMachineRef.current) focusMachineRef.current = new AdaptiveStateMachine({}, browserStore());
  const focusHistoryRef = useRef<{ score: number; timestamp: number }[]>([]);
  const activityTrackerRef = useRef<ActivityTracker | null>(null);
  // One score from the camera (when it is on) and from how the student reads,
  // scrolls and answers, so focus is tracked without a camera too.
  const focusModelRef = useRef<FocusModel | null>(null);
  if (!focusModelRef.current) focusModelRef.current = new FocusModel();
  const [focusReadout, setFocusReadout] = useState<FocusReadout | null>(null);

  // What is normal for this student (reading pace, eye openness, gaze and
  // blink rate), learned over the first two minutes of study and kept in this
  // browser, so the score is fair to people who read faster or slower.
  const [baseline, setBaseline] = useState<FocusBaseline | null>(null);
  const baselineRef = useRef<FocusBaseline | null>(null);
  baselineRef.current = baseline;
  const collectorRef = useRef<BaselineCollector | null>(null);
  const [calibrationProgress, setCalibrationProgress] = useState<number | null>(null);
  const cameraOnRef = useRef(false);
  useEffect(() => setBaseline(readBaseline(browserStore())), []);
  const [knowledgeGraph, setKnowledgeGraph] = useState<KnowledgeGraph | null>(null);

  // Time on another tab or app counts as lost focus. The camera cannot see the
  // screen, so the score drops to 0 straight away and the stretch is recorded
  // as time away until the student is back on the page.
  const awayRef = useRef(false);
  const lastAwaySecRef = useRef(0);
  const sectionTitleRef = useRef('');
  sectionTitleRef.current = currentSectionTitle;
  const [isAwayFromPage, setIsAwayFromPage] = useState(false);

  // Reminders call the student back from another tab or app during a session.
  // They are on unless turned off, and the browser is only asked for
  // notification permission from the offer shown once a session starts.
  const remindersRef = useRef<FocusReminders | null>(null);
  const [remindersOn, setRemindersOn] = useState(true);
  const [offerReminders, setOfferReminders] = useState(false);

  // Who the study tools write for, remembered in this browser.
  const [audience, setAudience] = useState<Audience>(DEFAULT_AUDIENCE);
  useEffect(() => setAudience(readAudience(browserStore())), []);
  const chooseAudience = useCallback((next: Audience) => {
    setAudience(next);
    writeAudience(browserStore(), next);
  }, []);

  useEffect(() => {
    remindersRef.current = new FocusReminders(browserReminderEnvironment());
    setRemindersOn(readReminderPref(browserStore()) !== 'off');
    return () => remindersRef.current?.setSession(null);
  }, []);

  useEffect(() => {
    const tracker = new ActivityTracker(60_000);
    activityTrackerRef.current = tracker;
    const recorder = recorderRef.current!;

    tracker.onAwayChange((away) => {
      awayRef.current = away;
      focusModelRef.current?.noteAway(away);
      setIsAwayFromPage(away);
      remindersRef.current?.setAway(away);
      if (away) {
        focusMachineRef.current?.noteAwayStart();
        setFocusScore(0);
        recorder.awayStart();
        void recorder.flush(true);
        return;
      }
      // Back on the page. Say how long the student was away and offer a recap,
      // which is only fetched if they ask, since it spends a model call.
      const seconds = recorder.awayEnd();
      focusMachineRef.current?.noteAwayEnd((seconds ?? 0) * 1000);
      const message = welcomeBackMessage(seconds, sectionTitleRef.current);
      if (message && seconds !== null) {
        lastAwaySecRef.current = seconds;
        setAgentMessage({
          message,
          buttons: [
            { label: 'Recap please', action: 'recap' },
            { label: 'Take a break', action: 'take_break' },
            { label: "I'm good", action: 'dismiss' },
          ],
        });
      }
    });
    tracker.start();

    // Send waiting readings every minute, and end the session when the page
    // closes, so nothing is left open.
    const flushTimer = setInterval(() => void recorder.flush(), 60_000);
    const onPageHide = () => void recorder.finish(true);
    window.addEventListener('pagehide', onPageHide);

    // Key presses, clicks, touches and scrolls feed the focus model. Pointer
    // moves do not, because they also reach a window in the background.
    const model = focusModelRef.current!;
    const onInput = () => model.noteInput();
    const onScroll = (event: Event) => {
      model.noteInput();
      const el = event.target;
      if (el instanceof HTMLElement && el.dataset.readingScroll !== undefined) {
        const progress = scrollProgress(el);
        model.noteScroll(progress);
        collectorRef.current?.noteScroll(progress);
      }
    };
    const inputs = ['keydown', 'click', 'touchstart'] as const;
    for (const name of inputs) document.addEventListener(name, onInput, { passive: true });
    document.addEventListener('scroll', onScroll, { passive: true, capture: true });
    // The camera updates the score many times a second while it is on. This
    // keeps the score moving without a camera, and when the camera goes quiet.
    const focusTimer = setInterval(() => {
      applyFocusRef.current();
      calibrationTickRef.current();
    }, 5_000);

    return () => {
      tracker.stop();
      clearInterval(flushTimer);
      clearInterval(focusTimer);
      window.removeEventListener('pagehide', onPageHide);
      for (const name of inputs) document.removeEventListener(name, onInput);
      document.removeEventListener('scroll', onScroll, { capture: true });
    };
  }, []);

  const activeMaterial = sources.find((s) => s.id === documentId)?.filename ?? null;
  useEffect(() => {
    remindersRef.current?.setSession(sessionId ? activeMaterial ?? 'your material' : null);
  }, [sessionId, activeMaterial]);
  useEffect(() => {
    remindersRef.current?.setBreak(isOnBreak);
    if (isOnBreak) focusMachineRef.current?.startBreak();
    else focusMachineRef.current?.endBreak();
  }, [isOnBreak]);
  useEffect(() => {
    remindersRef.current?.setEnabled(remindersOn);
  }, [remindersOn]);
  useEffect(() => {
    if (sessionId && shouldOfferReminders(readReminderPref(browserStore()), notificationPermission())) {
      setOfferReminders(true);
    }
  }, [sessionId]);

  const chooseReminders = useCallback(async (on: boolean) => {
    setOfferReminders(false);
    setRemindersOn(on);
    writeReminderPref(browserStore(), on ? 'on' : 'off');
    // Without permission the tab title flashes instead, so the answer only
    // changes how the student is called back.
    if (on && notificationPermission() === 'default') await requestNotificationPermission();
  }, []);

  useEffect(() => {
    recorderRef.current?.noteContentType(currentContentType);
    focusMachineRef.current?.noteContent(currentContentType);
  }, [currentContentType]);

  // Reading pace counts only in the reading view, against the expected
  // reading time of the open section.
  useEffect(() => {
    const model = focusModelRef.current!;
    if (currentContentType !== 'text' || !currentSectionId || !contentLoaded) {
      model.stopReading();
      collectorRef.current?.stopReading();
      return;
    }
    model.startReading(expectedReadingMs(summaryTextRef.current, baseline?.readingWpm ?? undefined));
    collectorRef.current?.startReading(wordCount(summaryTextRef.current));
    // Measure once the text has drawn, so a long section the student never
    // scrolls still counts as stalled at the top.
    const timer = setTimeout(() => {
      const el = document.querySelector<HTMLElement>('[data-reading-scroll]');
      if (!el) return;
      const progress = scrollProgress(el);
      model.noteScroll(progress);
      collectorRef.current?.noteScroll(progress);
    }, 800);
    return () => clearTimeout(timer);
  }, [currentContentType, currentSectionId, contentLoaded, baseline?.readingWpm]);

  // Learn the baseline during the first two minutes of an open session, and
  // again in a later session for any part still missing (the camera parts
  // when the camera was off the first time). Time on another tab or app and
  // breaks do not count.
  // One calibration per visit, so a part that could not be learned (no blink
  // rate after a short camera spell) waits for the next visit instead of
  // starting over straight away.
  const calibratedThisVisitRef = useRef(false);
  const isOnBreakRef = useRef(false);
  isOnBreakRef.current = isOnBreak;
  const startCalibration = useCallback(() => {
    if (collectorRef.current || calibratedThisVisitRef.current) return;
    const collector = new BaselineCollector();
    collector.tick();
    collector.noteAway(awayRef.current || isOnBreakRef.current);
    // Pick up a passage that is already open in the reading view.
    const el = document.querySelector<HTMLElement>('[data-reading-scroll]');
    if (el && summaryTextRef.current) {
      collector.startReading(wordCount(summaryTextRef.current));
      collector.noteScroll(scrollProgress(el));
    }
    collectorRef.current = collector;
    setCalibrationProgress(0);
  }, []);
  const finishCalibration = useCallback(() => {
    const collector = collectorRef.current;
    if (!collector) return;
    collectorRef.current = null;
    calibratedThisVisitRef.current = true;
    setCalibrationProgress(null);
    const fresh = collector.finish();
    if (!hasAnyPart(fresh)) return;
    const merged = mergeBaseline(baselineRef.current, fresh);
    writeBaseline(browserStore(), merged);
    setBaseline(merged);
  }, []);
  const calibrationTickRef = useRef<() => void>(() => {});
  calibrationTickRef.current = () => {
    const collector = collectorRef.current;
    if (!collector) return;
    if (collector.tick()) finishCalibration();
    else setCalibrationProgress(collector.progress);
  };
  useEffect(() => {
    if (!sessionId || !contentLoaded) return;
    if (needsCalibration(baselineRef.current, cameraOnRef.current)) startCalibration();
  }, [sessionId, contentLoaded, baseline, startCalibration]);
  useEffect(() => {
    collectorRef.current?.noteAway(isAwayFromPage || isOnBreak);
  }, [isAwayFromPage, isOnBreak]);
  const relearnBaseline = useCallback(() => {
    forgetBaseline(browserStore());
    collectorRef.current = null;
    calibratedThisVisitRef.current = false;
    setCalibrationProgress(null);
    // The effect above starts learning again while a session is open.
    setBaseline(null);
  }, []);
  const savedCameraCalibration = useMemo(() => cameraCalibration(baseline), [baseline]);

  // Load a document's sections from DB
  const loadDocument = useCallback(async (docId: string) => {
    setIsLoading(true);
    try {
      let secs = (await getSections(docId)).sections || [];
      const cached = cachedDocument(browserStore(), docId);
      if (secs.length === 0 && cached) {
        await restoreDocument(cached);
        secs = (await getSections(docId)).sections || [];
      }

      setSections(secs.map((s) => ({
        id: s.id, title: s.title, order: s.order,
        status: s.status || 'not_started', quiz_score: s.quiz_score, concepts: s.concepts || [], kind: s.kind,
      })));
      sectionsDataRef.current = secs;

      setDocumentId(docId);
      setSources(prev => prev.map(s => ({ ...s, isActive: s.id === docId })));
      setContentLoaded(true);
      setShowStudio(true);

      // Load knowledge graph
      try {
        const kgRes = await fetch(`${BACKEND_API_URL}/api/documents/${docId}/graph`);
        const kgData = await kgRes.json();
        if (kgData.knowledge_graph) setKnowledgeGraph(kgData.knowledge_graph);
      } catch { /* KG is optional */ }

      openSession(docId);

      // Get agent welcome
      const welcome = await agentWelcome(docId);
      setAgentMessage({ message: welcome.message, buttons: welcome.buttons || [] });

      // Load first section or the one agent suggests
      const nextSectionId = welcome.data?.next_section_id;
      if (nextSectionId) {
        loadSection(nextSectionId, secs);
      } else if (secs.length > 0) {
        loadSection(secs[0].id, secs);
      }
    } catch (err) {
      console.error('Failed to load document:', err);
    } finally {
      setIsLoading(false);
    }
  }, [openSession]);

  // Auto-restore last document on mount
  const hasRestored = useRef(false);
  useEffect(() => {
    if (hasRestored.current) return;
    hasRestored.current = true;

    (async () => {
      let res = await listDocuments();
      if (await restoreLostDocuments((res.documents || []).map((d) => d.id)) > 0) {
        res = await listDocuments();
      }
      if (res.documents?.length > 0) {
        setSources(res.documents.map((d) => ({
          id: d.id, filename: d.filename, isActive: false,
        })));
        loadDocument(res.documents[0].id);
      }
    })().catch(() => {});
  }, [loadDocument]);

  // Keep the browser's copy of the document in step with its progress, so a
  // restore brings back where the student was.
  useEffect(() => {
    recordProgress(browserStore(), documentId, sections);
  }, [documentId, sections]);

  // Load a specific section's content
  const loadSection = useCallback((sectionId: string, allSections?: StudySection[]) => {
    const secs = allSections || sectionsDataRef.current;
    const section = secs.find((s) => s.id === sectionId);
    if (!section) return;

    setCurrentSectionId(sectionId);
    setCurrentSectionTitle(section.title);
    setCurrentContentType('text');
    setCurrentData({
      type: 'text',
      data: readingData(section),
    });
    summaryTextRef.current = section.content;

    // Update progress to in_progress
    const docId = documentIdRef.current;
    if (docId) {
      saveProgress(docId, sectionId, 'in_progress').catch(() => {});
      setSections(prev => prev.map(s => (s.id === sectionId ? advanceSection(s, 'in_progress') : s)));
    }
  }, []);

  // Upload a new file
  const handleFileUpload = useCallback(async (files: File[]) => {
    const file = files[files.length - 1];
    if (!file) return;

    setIsLoading(true);
    setContentLoaded(false);
    setAgentMessage(null);

    try {
      const response = await sendFile(file, `${BACKEND_API_URL}/upload`, { audience });
      const result: UploadReply = await response.json();

      if (result.data?.sections) {
        const docId = result.id;
        const secs = result.data.sections;

        setDocumentId(docId);
        setSections(secs.map((s) => ({
          id: s.id, title: s.title, order: s.order,
          status: s.status || 'not_started', quiz_score: null, concepts: s.concepts || [], kind: s.kind,
        })));
        sectionsDataRef.current = secs;
        setKnowledgeGraph(result.data.knowledge_graph ?? null);
        rememberDocument(browserStore(), toCachedDocument(
          docId, file.name, result.data.summary ?? '', result.data.knowledge_graph, secs,
        ));
        setSources(prev => [
          { id: docId, filename: file.name, isActive: true },
          ...prev.map(s => ({ ...s, isActive: false })),
        ]);

        setContentLoaded(true);
        setShowStudio(true);

        openSession(docId);

        // Agent welcome
        const welcome = await agentWelcome(docId);
        setAgentMessage({ message: welcome.message, buttons: welcome.buttons || [] });

        // Load first section
        if (secs.length > 0) {
          loadSection(secs[0].id, secs);
        }
      } else {
        setAgentMessage({
          message: 'The file was read, but no study sections came back. Please try another file.',
          buttons: [],
        });
      }
    } catch (error) {
      console.error('Error uploading:', error);
      setAgentMessage({
        message: error instanceof UploadError
          ? error.message
          : 'Something went wrong while setting up this document. Please try again.',
        buttons: [],
      });
    } finally {
      setIsLoading(false);
    }
  }, [loadSection, setDocumentId, openSession, audience]);

  // Handle content type switch (from tabs)
  const handleContentTypeRequest = useCallback(async (type: string) => {
    if (!summaryTextRef.current || !currentSectionId) return;

    // If switching away from text, mark section as read
    if (currentContentType === 'text' && type !== 'text' && documentId) {
      saveProgress(documentId, currentSectionId, 'read').catch(() => {});
      setSections(prev => prev.map(s => (s.id === currentSectionId ? advanceSection(s, 'read') : s)));
    }

    if (type === 'text') {
      const section = sectionsDataRef.current.find((s) => s.id === currentSectionId);
      if (section) {
        setCurrentContentType('text');
        setCurrentData({ type: 'text', data: readingData(section) });
      }
      return;
    }

    setIsLoading(true);
    setCurrentContentType(type);
    try {
      const section = sectionsDataRef.current.find((s) => s.id === currentSectionId);
      const request = {
        text: summaryTextRef.current, documentId, sectionId: currentSectionId,
        kind: section?.kind, level: section?.level, audience,
      };
      let generated: ContentData | null = null;
      switch (type) {
        case 'flipcard': generated = await generateFlashcards(request); break;
        case 'quiz': generated = await generateQuiz(request); break;
        case 'mindmap': generated = await generateMindmap(request); break;
        case 'mini-game': generated = await generateMiniGame(request); break;
      }
      if (generated) {
        setCurrentData(generated);
      }
    } catch (err) {
      console.error('Content generation failed:', err);
      // Without this the tab kept the spinner's empty state and gave no reason.
      setAgentMessage({
        message: err instanceof BackendError ? err.message : 'Could not reach the StudyPilot server. Please try again in a minute.',
        buttons: [],
      });
    } finally {
      setIsLoading(false);
    }
  }, [currentSectionId, documentId, currentContentType, audience]);

  // Handle quiz completion → update section progress
  const handleQuizComplete = useCallback((score: number, total: number) => {
    if (!documentId || !currentSectionId) return;
    const pct = total > 0 ? score / total : 0;
    const status = pct >= 0.7 ? 'mastered' : 'tested';

    saveProgress(documentId, currentSectionId, status, pct).catch(() => {});

    // Update sidebar progress
    setSections(prev => prev.map(s => (s.id === currentSectionId ? advanceSection(s, status, pct) : s)));

    // Agent suggests next step
    if (pct >= 0.7) {
      const currentIdx = sectionsDataRef.current.findIndex((s) => s.id === currentSectionId);
      const next = sectionsDataRef.current[currentIdx + 1];
      setAgentMessage({
        message: `${score}/${total} correct! Section mastered. ${next ? `Ready for "${next.title}"?` : 'All sections complete!'}`,
        buttons: next
          ? [{ label: 'Next section', action: 'start_section', section_id: next.id }]
          : [{ label: 'Review from start', action: 'start_section', section_id: sectionsDataRef.current[0]?.id }],
      });
    } else {
      setAgentMessage({
        message: `${score}/${total}. Let's review with flashcards before moving on.`,
        buttons: [
          { label: 'Review with flashcards', action: 'switch_content', content_type: 'flipcard' },
          { label: 'Re-read section', action: 'switch_content', content_type: 'text' },
        ],
      });
    }
  }, [documentId, currentSectionId]);

  // Handle "Done with this section" click
  const handleSectionDone = useCallback(() => {
    if (!documentId || !currentSectionId) return;

    // Mark as read
    saveProgress(documentId, currentSectionId, 'read').catch(() => {});
    setSections(prev => prev.map(s => (s.id === currentSectionId ? advanceSection(s, 'read') : s)));

    // Agent suggests next step
    const currentIdx = sectionsDataRef.current.findIndex((s) => s.id === currentSectionId);
    const next = sectionsDataRef.current[currentIdx + 1];

    setAgentMessage({
      message: next
        ? `Section done! Want a quick quiz to lock it in, or move to "${next.title}"?`
        : 'Last section done! Take a quiz to test your understanding.',
      buttons: [
        { label: 'Take quiz', action: 'switch_content', content_type: 'quiz' },
        ...(next ? [{ label: `Next: ${next.title}`, action: 'start_section', section_id: next.id }] : []),
      ],
    });
  }, [documentId, currentSectionId]);

  // Handle agent card button clicks
  const handleAgentAction = useCallback((action: string, data?: Record<string, string>) => {
    setAgentMessage(null);
    focusMachineRef.current?.respond(replyForAction(action));

    switch (action) {
      case 'start_section':
        if (data?.section_id) loadSection(data.section_id);
        break;
      case 'next_section': {
        const currentIdx = sectionsDataRef.current.findIndex((s) => s.id === currentSectionId);
        const next = sectionsDataRef.current[currentIdx + 1];
        if (next) loadSection(next.id);
        break;
      }
      case 'switch_content':
        if (data?.content_type) handleContentTypeRequest(data.content_type);
        break;
      case 'review_previous':
        if (sectionsDataRef.current.length > 0) loadSection(sectionsDataRef.current[0].id);
        break;
      case 'take_break':
        setIsOnBreak(true);
        break;
      case 'recap': {
        const docTitle = sources.find((s) => s.id === documentIdRef.current)?.filename ?? currentSectionTitle;
        setAgentMessage({ message: 'Putting together a quick recap...', buttons: [] });
        agentRecap({
          documentTitle: docTitle,
          sectionTitle: currentSectionTitle,
          summaryText: summaryTextRef.current,
          contentType: currentContentType,
          absenceDurationSec: lastAwaySecRef.current,
          audience,
        })
          .then((recap) => setAgentMessage({ message: recap, buttons: [] }))
          .catch((err) => setAgentMessage({
            message: err instanceof BackendError ? err.message : 'The recap could not be written just now. Your place is saved, so carry on whenever you are ready.',
            buttons: [],
          }));
        break;
      }
      case 'dismiss':
      case 'focus_here':
        break;
    }
  }, [currentSectionId, currentSectionTitle, currentContentType, sources, audience, loadSection, handleContentTypeRequest]);

  // Focus tracking. Every score goes through the focus model, which counts
  // time on another tab or app as 0, and the checks below look for sustained
  // low focus.
  const applyFocus = useCallback(() => {
    const readout = focusModelRef.current!.read();
    const score = readout.score;
    setFocusScore(score);
    setFocusReadout(readout);
    // While away the recorder counts the time as 0 itself, and no study tool
    // should be suggested to a student who cannot see it.
    if (awayRef.current) return;
    recorderRef.current?.noteFocus(score, currentSectionId);

    if (!contentLoaded || !documentId || !currentSectionId) return;

    // Track focus history for prediction
    const now = Date.now();
    focusHistoryRef.current.push({ score, timestamp: now });
    // Keep last 60 seconds
    focusHistoryRef.current = focusHistoryRef.current.filter(h => now - h.timestamp < 60_000);
    // The predictor looks for focus about to fall below 35 within 30 seconds,
    // so the machine can act before it does.
    const prediction = predictFocus(focusHistoryRef.current);

    const decision = focusMachineRef.current!.update({
      score,
      idle: readout.state === 'idle',
      predictedDrop: prediction.isDecliningSteadily && prediction.predictedScore < 35,
      busy: !!agentMessage,
    }, now);
    if (!decision) return;

    if (decision.kind !== 'switch') {
      setAgentMessage(focusPrompt(decision));
      return;
    }
    // The backend words the switch for this section. If it cannot be reached,
    // the same switch is offered with plain wording.
    const fallback = focusPrompt(decision);
    const section = sectionsDataRef.current.find((sec) => sec.id === currentSectionId);
    agentFocusDrop(documentId, currentSectionId, currentContentType, {
      options: decision.options,
      sectionKind: section?.kind,
      trend: decision.trend,
      trendPerMinute: decision.trendPerMinute,
      studyMin: decision.studiedMin,
    })
      .then(action => setAgentMessage({ message: action.message || fallback.message, buttons: action.buttons?.length ? action.buttons : fallback.buttons }))
      .catch(() => setAgentMessage(fallback));
  }, [contentLoaded, documentId, currentSectionId, currentContentType, agentMessage]);
  const applyFocusRef = useRef(applyFocus);
  applyFocusRef.current = applyFocus;

  const handleFocusUpdate = useCallback((cameraScore: number, signals?: FocusSignals) => {
    focusModelRef.current?.noteCamera(cameraScore);
    if (signals) collectorRef.current?.noteCamera(signals);
    applyFocus();
  }, [applyFocus]);
  const handleCameraChange = useCallback((active: boolean) => {
    cameraOnRef.current = active;
    if (!active) {
      focusModelRef.current?.noteCameraOff();
      collectorRef.current?.noteCameraOff();
    } else if (sessionId && contentLoaded && needsCalibration(baselineRef.current, true)) {
      // The camera came on after the reading pace was learned, so learn the camera parts now.
      startCalibration();
    }
  }, [sessionId, contentLoaded, startCalibration]);
  const handleAnswer = useCallback((correct: boolean, ms: number) => {
    focusModelRef.current?.noteAnswer(correct, ms);
  }, []);

  // Source rename
  const handleSourceRenamed = useCallback((id: string, newName: string) => {
    setSources(prev => prev.map(s => s.id === id ? { ...s, filename: newName } : s));
  }, []);

  // Delete a material. The browser copy goes too, or the next visit would restore it.
  const handleSourceDelete = useCallback(async (id: string) => {
    // End the open session first, so its last readings never reach a
    // material that is being deleted.
    if (id === documentIdRef.current) await recorderRef.current?.finish();
    try {
      await deleteDocument(id);
    } catch (err) {
      console.error('Delete failed:', err);
      setAgentMessage({ message: 'That material could not be deleted just now. Please try again in a moment.', buttons: [] });
      if (id === documentIdRef.current) openSession(id);
      return;
    }
    forgetDocument(browserStore(), id);
    const remaining = sources.filter((s) => s.id !== id);
    setSources(remaining);
    if (id !== documentIdRef.current) return;

    setAgentMessage(null);
    if (remaining.length > 0) {
      loadDocument(remaining[0].id);
      return;
    }
    setDocumentId(null);
    setSections([]);
    sectionsDataRef.current = [];
    summaryTextRef.current = '';
    setCurrentSectionId(null);
    setCurrentSectionTitle('');
    setCurrentData(null);
    setKnowledgeGraph(null);
    setContentLoaded(false);
    openSession(null);
  }, [sources, loadDocument, setDocumentId, openSession]);

  // Absence
  const handleAbsenceStart = useCallback(() => {
    setIsAbsent(true);
    focusModelRef.current?.noteFaceMissing(true);
    recorderRef.current?.awayStart();
  }, []);
  const handleAbsenceEnd = useCallback(() => {
    setIsAbsent(false);
    focusModelRef.current?.noteFaceMissing(false);
    // The camera seeing the student again does not end time on another tab or app.
    if (!awayRef.current) recorderRef.current?.awayEnd();
    if (documentId && currentSectionId) {
      agentDistractionReturn(documentId, currentSectionId, currentSectionTitle)
        .then(action => setAgentMessage({ message: action.message, buttons: action.buttons || [] }))
        .catch(() => {});
    }
  }, [documentId, currentSectionId, currentSectionTitle]);

  // A passage selected in the reading view, on its way to the assistant.
  const [explainRequest, setExplainRequest] = useState<{ id: number; message: string } | null>(null);
  const handleExplain = useCallback((mode: ExplainMode, passage: string) => {
    setExplainRequest((last) => ({ id: (last?.id ?? 0) + 1, message: explainMessage(mode, passage) }));
  }, []);

  // Chat command handler
  const handleChatCommand = useCallback((command: string) => {
    switch (command) {
      case 'quiz':
      case 'flipcard':
      case 'mindmap':
      case 'mini-game':
        handleContentTypeRequest(command);
        break;
      case 'next_section': {
        const idx = sectionsDataRef.current.findIndex((s) => s.id === currentSectionId);
        const next = sectionsDataRef.current[idx + 1];
        if (next) loadSection(next.id);
        break;
      }
    }
  }, [handleContentTypeRequest, currentSectionId, loadSection]);

  // End session: send the last readings, end it and show the report. Closing
  // the report starts a fresh session on the same material.
  const [sessionReport, setSessionReport] = useState<SessionSummary | null>(null);
  const [sessionTimeline, setSessionTimeline] = useState<TimelineView | null>(null);
  const [endingSession, setEndingSession] = useState(false);
  const handleEndSession = useCallback(async () => {
    setEndingSession(true);
    sessionDocRef.current = null;
    setSessionId(null);
    const report = await recorderRef.current!.finish();
    setEndingSession(false);
    if (report) {
      const measured = focusMachineRef.current!.getTransitionHistory().map((r) => ({
        toContentType: STATE_TO_CONTENT_TYPE[r.toState],
        delta: r.delta,
        timestamp: r.timestamp,
      }));
      setSessionTimeline(describeTimeline(recorderRef.current!.lastTimeline, measured));
      setSessionReport(report);
    } else {
      setAgentMessage({ message: 'The session report could not be loaded just now. Your progress is saved.', buttons: [] });
      openSession(documentIdRef.current);
    }
  }, [openSession]);
  const closeSessionReport = useCallback(() => {
    setSessionReport(null);
    openSession(documentIdRef.current);
  }, [openSession]);

  // Section click in sidebar
  const handleSectionClick = useCallback((sectionId: string) => {
    loadSection(sectionId);
    setAgentMessage(null);
  }, [loadSection]);

  const closeRail = () => setRailOpen(false);
  const currentSection = sectionsDataRef.current.find((s) => s.id === currentSectionId);
  // The focus panel only shows from md up, so below that the chat sits in the corner.
  const chatRight = !isWide || !showStudio ? 20 : studioMinimized ? 268 : 340;

  return (
    <div className="flex h-screen overflow-hidden bg-paper text-ink">
      {/* Study path rail. A drawer on small screens, a column from lg up. */}
      <AnimatePresence>
        {railOpen && (
          <motion.div
            className="fixed inset-0 z-[64] bg-ink/30 backdrop-blur-[2px] lg:hidden"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={closeRail}
          />
        )}
      </AnimatePresence>
      <div
        className={`fixed inset-y-0 left-0 z-[65] w-[288px] flex-shrink-0 border-r border-line transition-transform duration-300 ease-out lg:static lg:z-auto lg:translate-x-0 ${
          railOpen ? 'translate-x-0 shadow-[var(--shadow-lift)]' : '-translate-x-full'
        }`}
      >
        <Sidebar
          onAddClick={() => { closeRail(); setShowModal(true); }}
          sources={sources}
          onSourceClick={(id) => { closeRail(); loadDocument(id); }}
          onSourceRenamed={handleSourceRenamed}
          onSourceDelete={handleSourceDelete}
          sections={sections}
          currentSectionId={currentSectionId}
          onSectionClick={(id) => { closeRail(); handleSectionClick(id); }}
          knowledgeGraph={knowledgeGraph}
          onEndSession={sessionId || endingSession ? () => { closeRail(); void handleEndSession(); } : undefined}
          endingSession={endingSession}
          remindersOn={remindersOn}
          onRemindersChange={(on) => void chooseReminders(on)}
          audience={audience}
          onAudienceChange={chooseAudience}
        />
      </div>

      <main className="relative flex min-w-0 flex-1 flex-col">
        <div className="flex items-center gap-3 border-b border-line bg-surface px-4 py-3 lg:hidden">
          <button
            onClick={() => setRailOpen(true)}
            aria-label="Open your study path"
            className="rounded-xl p-2 text-ink-soft hover:bg-raised hover:text-ink"
          >
            <Menu className="h-5 w-5" />
          </button>
          <span className="truncate text-ink">{currentSectionTitle || 'StudyPilot'}</span>
        </div>

        <AnimatePresence initial={false}>
          {agentMessage && (
            <AgentCard
              key={agentMessage.message}
              message={agentMessage.message}
              buttons={agentMessage.buttons}
              onAction={handleAgentAction}
              onDismiss={() => {
                setAgentMessage(null);
                focusMachineRef.current?.respond('dismissed');
              }}
            />
          )}
        </AnimatePresence>

        <AnimatePresence initial={false}>
          {offerReminders && sessionId && (
            <motion.div
              className="mx-4 mt-4 flex flex-col gap-3 rounded-[1.25rem] border border-line bg-surface px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between"
              initial={{ y: -12, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: -12, opacity: 0 }}
              transition={spring}
              role="region"
              aria-label="Focus reminders"
            >
              <p className="text-sm text-ink-soft">
                Want a nudge if you drift to another tab or app? StudyPilot can send a notification after 20 seconds away.
              </p>
              <div className="flex flex-shrink-0 gap-2">
                <button onClick={() => void chooseReminders(false)} className="rounded-full px-4 py-2 text-sm text-ink-soft hover:bg-raised hover:text-ink">
                  No thanks
                </button>
                <button onClick={() => void chooseReminders(true)} className="rounded-full bg-sky px-4 py-2 text-sm text-on-sky">
                  Turn on reminders
                </button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        <MainDisplay
          isLoading={isLoading}
          contentData={currentData}
          onUpload={() => setShowModal(true)}
          onContentTypeRequest={handleContentTypeRequest}
          onQuizComplete={handleQuizComplete}
          onAnswer={handleAnswer}
          onSectionDone={handleSectionDone}
          onExplain={handleExplain}
        />

        <AnimatePresence>
          {isAbsent && contentLoaded && !isOnBreak && (
            <motion.div
              className="absolute bottom-5 left-1/2 z-50 flex w-[calc(100%-2rem)] max-w-lg -translate-x-1/2 items-center justify-between gap-4 rounded-[1.5rem] bg-ink px-5 py-3.5 text-paper shadow-[var(--shadow-lift)]"
              initial={{ y: 40, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: 30, opacity: 0 }}
              transition={spring}
            >
              <span>Still with us?</span>
              <div className="flex gap-2">
                <button onClick={() => { setIsAbsent(false); recorderRef.current?.awayEnd(); }} className="rounded-full bg-paper/15 px-4 py-2 text-sm hover:bg-paper/25">
                  I&apos;m here
                </button>
                <button onClick={() => { setIsAbsent(false); recorderRef.current?.awayEnd(); setIsOnBreak(true); }} className="rounded-full bg-sun px-4 py-2 text-sm text-ink">
                  Take a break
                </button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        <AnimatePresence>{isOnBreak && <BreakScreen onBack={() => setIsOnBreak(false)} />}</AnimatePresence>
      </main>

      {/* Focus panel. Always mounted once a document is open so the camera keeps running. */}
      {showStudio && (
        <>
          <motion.div
            className="hidden flex-shrink-0 overflow-hidden border-l border-line md:block"
            initial={false}
            animate={{ width: studioMinimized ? 0 : 320, borderLeftWidth: studioMinimized ? 0 : 1 }}
            transition={softSpring}
          >
            <div className="relative h-full w-[320px]">
              <button
                onClick={() => setStudioMinimized(true)}
                className="absolute right-4 top-4 z-10 flex items-center gap-1.5 rounded-full border border-line bg-surface px-3 py-1.5 text-xs text-ink-soft transition-colors hover:text-ink"
                aria-label="Hide the focus panel"
              >
                Hide focus
                <ChevronsRight className="h-3.5 w-3.5" />
              </button>
              <StudioPanel
                onFocusUpdate={handleFocusUpdate}
                onCameraChange={handleCameraChange}
                readout={focusReadout}
                savedCalibration={savedCameraCalibration}
                calibration={{ progress: calibrationProgress, readingWpm: baseline?.readingWpm ?? null }}
                onRelearn={relearnBaseline}
                onAbsenceStart={handleAbsenceStart}
                onAbsenceEnd={handleAbsenceEnd}
                isContentLoaded={contentLoaded}
                isAway={isAwayFromPage}
              />
            </div>
          </motion.div>

          <AnimatePresence>
            {studioMinimized && (
              <motion.div
                className="fixed bottom-5 right-5 z-50 w-56 overflow-hidden rounded-[1.25rem] border border-line bg-night shadow-[var(--shadow-lift)]"
                initial={{ opacity: 0, scale: 0.85, x: 30 }}
                animate={{ opacity: 1, scale: 1, x: 0 }}
                exit={{ opacity: 0, scale: 0.85, x: 30 }}
                transition={spring}
              >
                <div className="relative aspect-video">
                  <MiniCameraPreview />
                  <div className="absolute inset-x-0 bottom-0 flex items-center justify-between bg-gradient-to-t from-night/90 to-transparent px-3 pb-2 pt-6">
                    <span className="flex items-center gap-1.5 text-sm text-white">
                      <span className={`h-2 w-2 rounded-full ${focusScore > 60 ? 'bg-mint' : focusScore > 30 ? 'bg-sun' : 'bg-coral'}`} />
                      Focus {focusScore}
                    </span>
                    <button onClick={() => setStudioMinimized(false)} className="rounded-full bg-white/15 px-2.5 py-1 text-xs text-white hover:bg-white/25">
                      Show
                    </button>
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </>
      )}

      <AnimatePresence>
        {sessionReport && <SessionReport report={sessionReport} timeline={sessionTimeline} onClose={closeSessionReport} />}
      </AnimatePresence>

      <AnimatePresence>
        {showModal && <UploadSourcesModal onClose={() => setShowModal(false)} handleFileUpload={handleFileUpload} />}
      </AnimatePresence>

      <AgentChat
        isVisible={contentLoaded}
        sessionId={sessionId}
        rightOffset={chatRight}
        context={{
          documentTitle: currentSectionTitle,
          summaryText: summaryTextRef.current,
          focusScore,
          contentType: currentContentType,
          distractionCount: 0,
          sessionDurationMin: 0,
          knowledgeGraph,
          sectionKind: currentSection?.kind,
          sectionLevel: currentSection?.level,
          audience,
        }}
        onCommand={handleChatCommand}
        request={explainRequest}
        onScrollToSection={(sectionId: string) => loadSection(sectionId)}
      />
    </div>
  );
}
