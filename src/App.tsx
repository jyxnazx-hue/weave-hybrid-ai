import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  MousePointer2,
  Hand,
  Lasso,
  Spline,
  SquareDashed,
  FileText,
  Image as ImageIcon,
  Pencil,
  Highlighter,
  StickyNote,
  Quote,
  Mic,
  Square,
  Crop,
  Upload,
  Search,
  FolderOpen,
  Sparkles,
  Maximize2,
  Trash2,
  History,
  ZoomIn,
  ZoomOut,
  Undo2,
  Redo2,
  HelpCircle,
  LayoutGrid,
  Plus,
  MoreHorizontal,
  X,
  ArrowLeft,
  Download,
  Pin,
  Bookmark,
  Tag,
  Layers,
  Send,
} from 'lucide-react';
import type {
  AppViewMode,
  CanvasTool,
  CardData,
  ConnectorEdge,
  DrawStroke,
  PastelTint,
  ResourceItem,
  SpatialBoard,
  TopFilterTab,
} from './types';
import {
  analyzeUploadedImage,
  distillCapturedText,
  extractKeyPointsFromSource,
  runInlineCursorAI,
  runJargonXRay,
  runMicroFlow,
  runScopedContextChat,
  synthesizeBoardBrief,
} from './services/aiRouter';
import { CanvasCard } from './components/CanvasCard';

declare const chrome:
  | {
      tabs?: { create: (opts: { url: string }) => void };
      runtime?: { getURL: (path: string) => string };
    }
  | undefined;

const STORAGE_KEY = 'weave_workspace_v3';
const CHANNEL_NAME = 'weave_sync_channel_v3';

const PASTEL_BG: Record<PastelTint, string> = {
  default: 'bg-white border-gray-200/90',
  cream: 'bg-[#faf6ee] border-[#ebe2d1]',
  pink: 'bg-[#fdf2f6] border-[#f4dce6]',
  sky: 'bg-[#f1f7fb] border-[#d9e8f3]',
  sage: 'bg-[#f2f7f3] border-[#dce8df]',
  lavender: 'bg-[#f5f3fb] border-[#e4dff3]',
};

const PASTEL_SWATCHES: { id: PastelTint; label: string; dot: string }[] = [
  { id: 'default', label: 'Paper White', dot: 'bg-white' },
  { id: 'cream', label: 'Warm Cream', dot: 'bg-[#f5ebd6]' },
  { id: 'pink', label: 'Soft Blush', dot: 'bg-[#fadce8]' },
  { id: 'sky', label: 'Pale Sky', dot: 'bg-[#d9ecf8]' },
  { id: 'sage', label: 'Sage Mist', dot: 'bg-[#dcecdf]' },
  { id: 'lavender', label: 'Soft Lavender', dot: 'bg-[#e6e0f8]' },
];

const WeaveLogo: React.FC = () => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    className="w-5 h-5 text-gray-800 shrink-0"
  >
    <path
      d="M4 7C7.5 7 8.5 17 12 17C15.5 17 16.5 7 20 7"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
    />
    <path
      d="M4 17C7.5 17 8.5 7 12 7C15.5 7 16.5 17 20 17"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeOpacity="0.45"
      strokeLinecap="round"
    />
  </svg>
);

export function App() {
  const initialMode: AppViewMode = useMemo(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get('mode') === 'sidepanel' ? 'sidepanel' : 'canvas';
  }, []);

  // Start completely empty so user adds all notes & boards themselves
  const [viewMode, setViewMode] = useState<AppViewMode>(initialMode);
  const [cards, setCards] = useState<CardData[]>([]);
  const [boards, setBoards] = useState<SpatialBoard[]>([]);
  const [edges, setEdges] = useState<ConnectorEdge[]>([]);
  const [strokes, setStrokes] = useState<DrawStroke[]>([]);
  const [resources, setResources] = useState<ResourceItem[]>([]);

  // Undo / Redo History
  const [past, setPast] = useState<
    { cards: CardData[]; boards: SpatialBoard[]; edges: ConnectorEdge[] }[]
  >([]);
  const [future, setFuture] = useState<
    { cards: CardData[]; boards: SpatialBoard[]; edges: ConnectorEdge[] }[]
  >([]);

  // Canvas Tools & Navigation
  const [activeTool, setActiveTool] = useState<CanvasTool>('select');
  const [topTab, setTopTab] = useState<TopFilterTab>('all');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [connectSourceId, setConnectSourceId] = useState<string | null>(null);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [zoom, setZoom] = useState(1);
  const [focusMode, setFocusMode] = useState(false);

  // Right Drawers (Library vs Boards vs Resources vs Help)
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [librarySearch, setLibrarySearch] = useState('');
  const [libraryFilter, setLibraryFilter] = useState<'all' | 'captured' | 'saved'>('all');
  const [boardsDrawerOpen, setBoardsDrawerOpen] = useState(false);
  const [resourcesOpen, setResourcesOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [minimapOpen, setMinimapOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);

  // Board Hover & Overflow Menu State
  const [hoveredBoardId, setHoveredBoardId] = useState<string | null>(null);
  const [boardMoreId, setBoardMoreId] = useState<string | null>(null);

  // Double-Click Empty Canvas Spatial Prompt
  const [canvasPromptPos, setCanvasPromptPos] = useState(
    null as {
      screenX: number;
      screenY: number;
      worldX: number;
      worldY: number;
    } | null
  );
  const [canvasPromptInput, setCanvasPromptInput] = useState('');
  const [canvasPromptBusy, setCanvasPromptBusy] = useState(false);

  // Scoped Context Chats (Board & Source Chats)
  const [activeChatScope, setActiveChatScope] = useState<{
    id: string;
    title: string;
  } | null>(null);
  const [chatsByScope, setChatsByScope] = useState<
    Record<string, { role: 'user' | 'assistant'; text: string }[]>
  >({});
  const [chatInput, setChatInput] = useState('');
  const [chatBusy, setChatBusy] = useState(false);

  // Side Panel (Capture Panel) State
  const [spMode, setSpMode] = useState<'note' | 'pen' | 'voice' | 'snap' | 'upload'>('note');
  const [spText, setSpText] = useState('');
  const [spSelectedId, setSpSelectedId] = useState<string | null>(null);
  const [spGeminiInput, setSpGeminiInput] = useState('');
  const [spBusy, setSpBusy] = useState(false);
  const [spRecording, setSpRecording] = useState(false);
  const [spSlashMenu, setSpSlashMenu] = useState<'/' | '>' | null>(null);

  // Draft Studio State
  const [draftBoardId, setDraftBoardId] = useState<string>('');
  const [draftMarkdown, setDraftMarkdown] = useState<string>('');
  const [draftCitations, setDraftCitations] = useState<
    { index: number; cardId: string; label: string }[]
  >([]);
  const [highlightedSourceId, setHighlightedSourceId] = useState<string | null>(
    null
  );
  const [draftBusy, setDraftBusy] = useState(false);

  const isRemoteSyncRef = useRef(false);
  const channelRef = useRef(null as BroadcastChannel | null);
  const imageInputRef = useRef(null as HTMLInputElement | null);
  const uploadInputRef = useRef(null as HTMLInputElement | null);
  const spRecorderRef = useRef(null as MediaRecorder | null);
  const activeStrokeRef = useRef(null as DrawStroke | null);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed.cards)) setCards(parsed.cards);
        if (Array.isArray(parsed.boards)) setBoards(parsed.boards);
        if (Array.isArray(parsed.edges)) setEdges(parsed.edges);
        if (Array.isArray(parsed.resources)) setResources(parsed.resources);
      }
    } catch {
      // Ignore parse errors
    }
  }, []);

  useEffect(() => {
    const bc = new BroadcastChannel(CHANNEL_NAME);
    channelRef.current = bc;
    bc.onmessage = (event) => {
      if (event.data?.type === 'SYNC_STATE') {
        isRemoteSyncRef.current = true;
        setCards(event.data.cards);
        setBoards(event.data.boards);
        setEdges(event.data.edges);
        setResources(event.data.resources);
      }
    };
    return () => bc.close();
  }, []);

  useEffect(() => {
    if (isRemoteSyncRef.current) {
      isRemoteSyncRef.current = false;
      return;
    }
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ cards, boards, edges, resources })
      );
      channelRef.current?.postMessage({
        type: 'SYNC_STATE',
        cards,
        boards,
        edges,
        resources,
      });
    } catch {
      // Ignore quota errors
    }
  }, [cards, boards, edges, resources]);

  const pushHistory = () => {
    setPast((p) => [...p.slice(-19), { cards, boards, edges }]);
    setFuture([]);
  };

  const handleUndo = () => {
    setPast((p) => {
      if (p.length === 0) return p;
      const prev = p[p.length - 1];
      setFuture((f) => [{ cards, boards, edges }, ...f]);
      setCards(prev.cards);
      setBoards(prev.boards);
      setEdges(prev.edges);
      return p.slice(0, -1);
    });
  };

  const handleRedo = () => {
    setFuture((f) => {
      if (f.length === 0) return f;
      const next = f[0];
      setPast((p) => [...p, { cards, boards, edges }]);
      setCards(next.cards);
      setBoards(next.boards);
      setEdges(next.edges);
      return f.slice(1);
    });
  };

  const updateCard = (cardId: string, patch: Partial<CardData>) => {
    setCards((prev) =>
      prev.map((c) => (c.id === cardId ? { ...c, ...patch } : c))
    );
  };

  const deleteCard = (cardId: string) => {
    pushHistory();
    setCards((prev) => prev.filter((c) => c.id !== cardId));
    setEdges((prev) =>
      prev.filter((e) => e.fromCardId !== cardId && e.toCardId !== cardId)
    );
    setSelectedIds((prev) => prev.filter((id) => id !== cardId));
  };

  const duplicateCard = (cardId: string) => {
    const src = cards.find((c) => c.id === cardId);
    if (!src) return;
    pushHistory();
    setCards((prev) => [
      ...prev,
      {
        ...src,
        id: `card-${Date.now()}`,
        x: src.x + 28,
        y: src.y + 28,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      },
    ]);
  };

  const createNote = (params: {
    x?: number;
    y?: number;
    title?: string;
    body?: string;
    tint?: PastelTint;
    kind?: CardData['kind'];
    inLibraryOnly?: boolean;
  }) => {
    pushHistory();
    const newCard: CardData = {
      id: `card-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      title: params.title ?? '',
      body: params.body ?? '',
      kind: params.kind ?? 'note',
      x: params.x ?? 220 - pan.x + (cards.length % 4) * 32,
      y: params.y ?? 160 - pan.y + (cards.length % 4) * 32,
      width: 272,
      height: 200,
      tint: params.tint ?? 'default',
      inLibraryOnly: params.inLibraryOnly,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    setCards((prev) => [newCard, ...prev]);
    setSelectedIds([newCard.id]);
    return newCard;
  };

  const createBoard = (x?: number, y?: number, title = 'Untitled Board') => {
    pushHistory();
    const b: SpatialBoard = {
      id: `board-${Date.now()}`,
      title,
      x: x ?? 200 - pan.x,
      y: y ?? 140 - pan.y,
      width: 560,
      height: 400,
      tint: 'default',
    };
    setBoards((prev) => [...prev, b]);
    return b;
  };

  const alignToGrid = () => {
    pushHistory();
    const cols = 3;
    setCards((prev) =>
      prev.map((c, idx) => ({
        ...c,
        x: 140 + (idx % cols) * 300,
        y: 130 + Math.floor(idx / cols) * 230,
      }))
    );
  };

  // Card AI Handlers
  const handleRunXRay = async (cardId: string) => {
    const c = cards.find((item) => item.id === cardId);
    if (!c) return;
    const { points, source } = await runJargonXRay(`${c.title}. ${c.body}`);
    updateCard(cardId, { xrayPoints: points, inferenceSource: source });
  };

  const handleRunMicroFlow = async (cardId: string) => {
    const c = cards.find((item) => item.id === cardId);
    if (!c) return;
    const { nodes, source } = await runMicroFlow(`${c.title}. ${c.body}`);
    updateCard(cardId, { microFlow: nodes, inferenceSource: source });
  };

  const handleRunInlineCommand = async (
    cardId: string,
    cmd: 'simplify' | 'distill' | 'continue' | 'counter' | 'questions' | 'latex'
  ) => {
    const c = cards.find((item) => item.id === cardId);
    if (!c) return;
    const { output, source } = await runInlineCursorAI({
      command: cmd,
      text: c.body || c.title,
    });
    updateCard(cardId, {
      body:
        cmd === 'continue' || cmd === 'latex'
          ? `${c.body}\n\n${output}`.trim()
          : output,
      aiGenerated: true,
      inferenceSource: source,
      updatedAt: Date.now(),
    });
  };

  // Side Panel Add Note
  const handleSidePanelAdd = async () => {
    const raw = spText.trim();
    if (!raw) return;
    setSpText('');
    const created = createNote({
      title: 'Note',
      body: raw,
      tint: spMode === 'pen' ? 'cream' : 'default',
      inLibraryOnly: true,
    });
    setSpSelectedId(created.id);
    setSpBusy(true);
    try {
      const { title, body, source } = await distillCapturedText(raw);
      updateCard(created.id, {
        title,
        body,
        inferenceSource: source,
      });
    } finally {
      setSpBusy(false);
    }
  };

  // Side Panel Bottom "Ask Gemini Nano" Pill
  const handleSidePanelAskGemini = async (e: React.FormEvent) => {
    e.preventDefault();
    const query = spGeminiInput.trim();
    if (!query) return;
    setSpGeminiInput('');
    setSpBusy(true);

    const sk = createNote({
      title: 'Thinking...',
      body: '',
      inLibraryOnly: true,
    });
    updateCard(sk.id, { isSkeleton: true });

    try {
      const contextText = cards.map((c) => `${c.title}: ${c.body}`).join('\n');
      const items = await extractKeyPointsFromSource({
        sourceText: `${query}\n\n${contextText}`,
        sourceLabel: 'Capture Session',
      });
      setCards((prev) => prev.filter((c) => c.id !== sk.id));
      items.forEach((it, i) => {
        const added = createNote({
          title: it.title,
          body: it.body,
          tint: 'sky',
          inLibraryOnly: true,
          x: 160 + i * 290,
          y: 160,
        });
        updateCard(added.id, { aiGenerated: true, inferenceSource: 'ON_DEVICE' });
      });
    } finally {
      setSpBusy(false);
    }
  };

  // Side Panel Voice Recorder
  const toggleSidePanelVoice = async () => {
    if (spRecording) {
      spRecorderRef.current?.stop();
      setSpRecording(false);
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      const chunks: Blob[] = [];
      const start = Date.now();
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunks.push(ev.data);
      };
      recorder.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(chunks, { type: 'audio/webm' });
        const audioUrl = URL.createObjectURL(blob);
        const dur = Math.max(1, Math.round((Date.now() - start) / 1000));
        const note = createNote({
          title: 'Voice Note',
          body: 'Spoken reasoning attached.',
          tint: 'lavender',
          inLibraryOnly: true,
        });
        updateCard(note.id, {
          voiceNotes: [
            {
              id: `vn-${Date.now()}`,
              audioUrl,
              transcript: `Voice memo (${dur}s)`,
              durationSec: dur,
              createdAt: Date.now(),
            },
          ],
        });
        setResources((prev) => [
          {
            id: `res-${Date.now()}`,
            name: `Voice Memo (${dur}s)`,
            type: 'voice',
            anchor: 'Audio capture',
            cardId: note.id,
            addedAt: Date.now(),
          },
          ...prev,
        ]);
      };
      spRecorderRef.current = recorder;
      recorder.start();
      setSpRecording(true);
    } catch {
      const note = createNote({
        title: 'Voice Reasoning',
        body: 'Spoken explanation note.',
        tint: 'lavender',
        inLibraryOnly: true,
      });
      setSpSelectedId(note.id);
    }
  };

  // Upload PDF / Document / Image
  const handleFileUpload = async (
    e: React.ChangeEvent<HTMLInputElement>,
    targetLibraryOnly = false
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (file.type.startsWith('image/')) {
      const reader = new FileReader();
      reader.onload = async () => {
        const dataUrl = String(reader.result || '');
        const note = createNote({
          title: 'Analyzing visual...',
          body: '',
          kind: 'diagram',
          inLibraryOnly: targetLibraryOnly,
        });
        updateCard(note.id, { imageUrl: dataUrl, isSkeleton: true });
        const res = await analyzeUploadedImage({ dataUrl, fileName: file.name });
        updateCard(note.id, {
          title: res.title,
          body: res.body,
          isSkeleton: false,
          aiGenerated: true,
          inferenceSource: res.source,
        });
        setResources((prev) => [
          {
            id: `res-${Date.now()}`,
            name: file.name,
            type: 'image',
            anchor: 'Image resource',
            cardId: note.id,
            addedAt: Date.now(),
          },
          ...prev,
        ]);
      };
      reader.readAsDataURL(file);
    } else {
      const raw = await file.text().catch(() => '');
      const clean =
        raw.replace(/[^\x20-\x7E\n]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 3500) ||
        `Imported resource: ${file.name}`;
      const note = createNote({
        title: file.name,
        body: clean.slice(0, 320),
        tint: 'cream',
        inLibraryOnly: targetLibraryOnly,
      });
      updateCard(note.id, { sourceLabel: `${file.name} · p. 1` });
      setResources((prev) => [
        {
          id: `res-${Date.now()}`,
          name: file.name,
          type: 'pdf',
          anchor: 'p. 1',
          cardId: note.id,
          addedAt: Date.now(),
        },
        ...prev,
      ]);
    }
    e.target.value = '';
  };

  // Open Draft Studio for a Board
  const openDraftStudio = async (boardId?: string) => {
    const board = boards.find((b) => b.id === boardId) || boards[0];
    const scopedCards = board
      ? cards.filter(
          (c) =>
            c.boardId === board.id ||
            (c.x >= board.x - 40 &&
              c.x <= board.x + board.width &&
              c.y >= board.y - 40 &&
              c.y <= board.y + board.height)
        )
      : cards;

    setDraftBoardId(board?.id || '');
    setViewMode('draft');
    setDraftBusy(true);
    try {
      const res = await synthesizeBoardBrief({
        boardTitle: board?.title || 'Draft Studio',
        cards: scopedCards.length ? scopedCards : cards,
      });
      setDraftMarkdown(res.markdown);
      setDraftCitations(res.citations);
    } finally {
      setDraftBusy(false);
    }
  };

  // Double-Click Empty Canvas -> Floating Ask Gemini Prompt (Find / Navigate / Generate)
  const handleCanvasDoubleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const worldX = (e.clientX - rect.left - pan.x) / zoom;
    const worldY = (e.clientY - rect.top - pan.y) / zoom;
    setCanvasPromptPos({
      screenX: Math.min(window.innerWidth - 350, Math.max(20, e.clientX - 150)),
      screenY: Math.min(window.innerHeight - 150, Math.max(70, e.clientY - 24)),
      worldX,
      worldY,
    });
    setCanvasPromptInput('');
  };

  const handleCanvasPromptSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canvasPromptPos || !canvasPromptInput.trim()) return;
    const q = canvasPromptInput.trim();

    // 1. Navigate to Board if title matches
    const boardMatch = boards.find((b) =>
      b.title.toLowerCase().includes(q.toLowerCase())
    );
    if (boardMatch) {
      setPan({ x: -boardMatch.x + 140, y: -boardMatch.y + 110 });
      setCanvasPromptPos(null);
      return;
    }

    // 2. Find & jump to existing note if prefixed with "find "
    if (q.toLowerCase().startsWith('find ')) {
      const term = q.slice(5).trim().toLowerCase();
      const cardMatch = cards.find(
        (c) =>
          c.title.toLowerCase().includes(term) ||
          c.body.toLowerCase().includes(term)
      );
      if (cardMatch) {
        setPan({ x: -cardMatch.x + 260, y: -cardMatch.y + 180 });
        setSelectedIds([cardMatch.id]);
        setCanvasPromptPos(null);
        return;
      }
    }

    // 3. Otherwise generate a new note at the double-clicked coordinates
    setCanvasPromptBusy(true);
    try {
      const { title, body, source } = await distillCapturedText(q);
      const created = createNote({
        x: canvasPromptPos.worldX,
        y: canvasPromptPos.worldY,
        title,
        body,
        tint: 'sky',
      });
      updateCard(created.id, { aiGenerated: true, inferenceSource: source });
      setCanvasPromptPos(null);
    } finally {
      setCanvasPromptBusy(false);
    }
  };

  // Dragging cards on canvas
  const handleCardMouseDown = (e: React.MouseEvent, cardId: string) => {
    e.stopPropagation();

    if (activeTool === 'connect') {
      if (!connectSourceId) {
        setConnectSourceId(cardId);
      } else if (connectSourceId !== cardId) {
        pushHistory();
        setEdges((prev) => [
          ...prev,
          {
            id: `edge-${Date.now()}`,
            fromCardId: connectSourceId,
            toCardId: cardId,
          },
        ]);
        setConnectSourceId(null);
        setActiveTool('select');
      }
      return;
    }

    if (e.shiftKey) {
      setSelectedIds((prev) =>
        prev.includes(cardId)
          ? prev.filter((id) => id !== cardId)
          : [...prev, cardId]
      );
    } else if (!selectedIds.includes(cardId)) {
      setSelectedIds([cardId]);
    }

    const target = cards.find((c) => c.id === cardId);
    if (!target || target.locked) return;
    const startX = e.clientX;
    const startY = e.clientY;
    const origX = target.x;
    const origY = target.y;

    const onMove = (ev: MouseEvent) => {
      updateCard(cardId, {
        x: origX + (ev.clientX - startX) / zoom,
        y: origY + (ev.clientY - startY) / zoom,
      });
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  // =========================================================================
  // 1. CHROME CAPTURE SIDE PANEL (?mode=sidepanel)
  // =========================================================================
  if (viewMode === 'sidepanel') {
    const selectedSpCard = cards.find((c) => c.id === spSelectedId);
    return (
      <div className="flex h-screen flex-col bg-[#f9fafb] text-gray-800 font-sans">
        {/* Header: Original Weave Icon + Canvas Pill */}
        <header className="flex items-center justify-between border-b border-gray-200/80 bg-white px-4 py-3">
          <div className="flex items-center gap-2">
            <WeaveLogo />
            <span className="text-[17px] font-semibold tracking-tight text-gray-900">
              Weave
            </span>
          </div>
          <button
            onClick={() => {
              if (chrome?.tabs?.create && chrome?.runtime?.getURL) {
                chrome.tabs.create({ url: chrome.runtime.getURL('index.html') });
              } else {
                setViewMode('canvas');
              }
            }}
            className="flex items-center gap-1.5 rounded-full bg-gray-900 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-gray-800 transition"
          >
            <span>Canvas</span>
            <span className="h-1.5 w-1.5 rounded-full bg-white" />
          </button>
        </header>

        {/* 5 Capture Mode Pills: note · pen · voice · snap · upload */}
        <div className="bg-white px-3.5 pt-3 pb-2 border-b border-gray-200/70">
          <div className="flex items-center justify-between gap-1 mb-2.5">
            {(
              [
                { id: 'note', label: 'note', icon: FileText },
                { id: 'pen', label: 'pen', icon: Pencil },
                { id: 'voice', label: 'voice', icon: Mic },
                { id: 'snap', label: 'snap', icon: Crop },
                { id: 'upload', label: 'upload', icon: Upload },
              ] as const
            ).map((item) => {
              const Icon = item.icon;
              const active = spMode === item.id;
              return (
                <button
                  key={item.id}
                  onClick={() => {
                    setSpMode(item.id);
                    if (item.id === 'voice') toggleSidePanelVoice();
                    if (item.id === 'upload') uploadInputRef.current?.click();
                  }}
                  className={`flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium transition ${
                    active
                      ? 'bg-sky-800 text-white'
                      : 'text-gray-600 hover:bg-gray-100'
                  }`}
                >
                  {item.id === 'voice' && spRecording ? (
                    <Square className="w-3 h-3" />
                  ) : (
                    <Icon className="w-3.5 h-3.5" />
                  )}
                  <span>{item.id === 'voice' && spRecording ? 'stop' : item.label}</span>
                </button>
              );
            })}
          </div>

          <input
            ref={uploadInputRef}
            type="file"
            accept=".pdf,.txt,.md,image/*"
            onChange={(e) => handleFileUpload(e, true)}
            className="hidden"
          />

          {/* Clean Composer Box */}
          <div className="relative rounded-2xl border border-gray-200 bg-white p-3 focus-within:border-sky-700/60 transition">
            <textarea
              value={spText}
              onChange={(e) => {
                const v = e.target.value;
                setSpText(v);
                if (v.endsWith('/')) setSpSlashMenu('/');
                else if (v.endsWith('>')) setSpSlashMenu('>');
                else if (spSlashMenu) setSpSlashMenu(null);
              }}
              placeholder="/ to write   > for AI actions"
              rows={4}
              className="scrollbar-subtle w-full resize-none bg-transparent text-[13.5px] leading-relaxed text-gray-800 placeholder:text-gray-400 focus:outline-none"
            />
          </div>

          {/* Centered Rounded Add Pill */}
          <div className="mt-2.5 flex justify-center">
            <button
              onClick={handleSidePanelAdd}
              disabled={spBusy || !spText.trim()}
              className="flex items-center gap-1.5 rounded-full bg-gray-900 px-5 py-1.5 text-xs font-medium text-white disabled:opacity-40 hover:bg-gray-800 transition"
            >
              <span>{spBusy ? 'Adding' : 'Add'}</span>
              <span className="h-1.5 w-1.5 rounded-full bg-white" />
            </button>
          </div>
        </div>

        {/* Selected Note Options Bar + Live Captured Cards */}
        <div className="scrollbar-subtle flex-1 overflow-y-auto px-3.5 py-3 space-y-2.5">
          {selectedSpCard && (
            <div className="flex items-center justify-between rounded-full bg-gray-900 px-3 py-1.5 text-[11px] text-white">
              <span className="truncate max-w-28">{selectedSpCard.title || 'Note'}</span>
              <div className="flex items-center gap-1.5">
                {PASTEL_SWATCHES.slice(0, 4).map((sw) => (
                  <button
                    key={sw.id}
                    onClick={() => updateCard(selectedSpCard.id, { tint: sw.id })}
                    className={`h-3 w-3 rounded-full border border-white/40 ${sw.dot}`}
                  />
                ))}
                <button
                  onClick={() =>
                    updateCard(selectedSpCard.id, { inLibraryOnly: false })
                  }
                  className="rounded-full bg-white/15 px-2 py-0.5 text-[10px] hover:bg-white/25"
                >
                  Send to Board
                </button>
                <button
                  onClick={() => {
                    deleteCard(selectedSpCard.id);
                    setSpSelectedId(null);
                  }}
                  className="text-gray-300 hover:text-white"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </div>
            </div>
          )}

          {cards.map((card) =>
            card.isSkeleton ? (
              <div
                key={card.id}
                className="rounded-2xl border border-gray-200 bg-white p-4 animate-pulse space-y-2"
              >
                <div className="h-4 w-1/2 rounded-full bg-gray-200" />
                <div className="h-3 w-full rounded-full bg-gray-100" />
                <div className="h-3 w-4/5 rounded-full bg-gray-100" />
              </div>
            ) : (
              <div
                key={card.id}
                onClick={() => setSpSelectedId(card.id)}
                className={`rounded-2xl border p-3.5 transition cursor-pointer ${
                  PASTEL_BG[card.tint || 'default']
                } ${
                  spSelectedId === card.id
                    ? 'ring-1 ring-sky-700'
                    : 'hover:border-gray-300'
                }`}
              >
                <input
                  type="text"
                  value={card.title}
                  onChange={(e) => updateCard(card.id, { title: e.target.value })}
                  placeholder="Untitled"
                  className="w-full bg-transparent text-sm font-semibold text-gray-900 focus:outline-none mb-1"
                />
                <textarea
                  value={card.body}
                  onChange={(e) => updateCard(card.id, { body: e.target.value })}
                  rows={3}
                  className="scrollbar-subtle w-full resize-none bg-transparent text-xs leading-relaxed text-gray-700 focus:outline-none"
                />
              </div>
            )
          )}
        </div>

        {/* Bottom Rounded "Ask Gemini" Pill */}
        <form
          onSubmit={handleSidePanelAskGemini}
          className="border-t border-gray-200/80 bg-white p-3"
        >
          <div className="flex items-center gap-2 rounded-full border border-gray-200 bg-gray-50 px-3.5 py-2 focus-within:border-sky-700 focus-within:bg-white transition">
            <Sparkles className="w-3.5 h-3.5 text-sky-700 shrink-0" />
            <input
              type="text"
              value={spGeminiInput}
              onChange={(e) => setSpGeminiInput(e.target.value)}
              placeholder="Ask Gemini"
              className="flex-1 bg-transparent text-xs text-gray-800 placeholder:text-gray-400 focus:outline-none"
            />
            <button
              type="submit"
              disabled={spBusy || !spGeminiInput.trim()}
              className="rounded-full p-1 text-gray-600 hover:bg-gray-200/70 disabled:opacity-35"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          </div>
        </form>
      </div>
    );
  }

  // =========================================================================
  // 3. DRAFT STUDIO (Full-Page Cited Markdown Editor)
  // =========================================================================
  if (viewMode === 'draft') {
    const activeBoard = boards.find((b) => b.id === draftBoardId) || boards[0];
    return (
      <div className="flex h-screen bg-[#f9fafb] text-gray-800 font-sans">
        <div className="flex-1 flex flex-col">
          <header className="flex items-center justify-between border-b border-gray-200 bg-white px-6 py-3">
            <div className="flex items-center gap-3">
              <button
                onClick={() => setViewMode('canvas')}
                className="flex items-center gap-1.5 rounded-full border border-gray-200 px-3.5 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Canvas</span>
              </button>
              <span className="text-sm font-semibold text-gray-900">
                Draft Studio {activeBoard ? `· ${activeBoard.title}` : ''}
              </span>
            </div>
            <button
              onClick={() => {
                const blob = new Blob([draftMarkdown], {
                  type: 'text/markdown',
                });
                const a = document.createElement('a');
                a.href = URL.createObjectURL(blob);
                a.download = 'weave-draft.md';
                a.click();
              }}
              className="flex items-center gap-1.5 rounded-full bg-gray-900 px-4 py-1.5 text-xs font-medium text-white hover:bg-gray-800"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export .md</span>
            </button>
          </header>

          <div className="scrollbar-subtle flex-1 overflow-y-auto px-10 py-8">
            <div className="mx-auto max-w-2xl">
              {draftBusy ? (
                <div className="space-y-3 animate-pulse">
                  <div className="h-6 w-1/2 rounded-full bg-gray-200" />
                  <div className="h-4 w-full rounded-full bg-gray-100" />
                  <div className="h-4 w-5/6 rounded-full bg-gray-100" />
                </div>
              ) : (
                <>
                  {draftCitations.length > 0 && (
                    <div className="mb-4 flex flex-wrap gap-1.5">
                      {draftCitations.map((cit) => (
                        <button
                          key={cit.index}
                          onClick={() => setHighlightedSourceId(cit.cardId)}
                          className={`rounded-full border px-2.5 py-0.5 text-xs transition ${
                            highlightedSourceId === cit.cardId
                              ? 'border-sky-800 bg-sky-800 text-white'
                              : 'border-gray-200 bg-white text-gray-700 hover:bg-gray-100'
                          }`}
                        >
                          [{cit.index}] {cit.label}
                        </button>
                      ))}
                    </div>
                  )}
                  <textarea
                    value={draftMarkdown}
                    onChange={(e) => setDraftMarkdown(e.target.value)}
                    placeholder="Start writing or synthesize from a Spatial Board..."
                    className="scrollbar-subtle w-full `min-h-130 resize-none bg-transparent text-[15px] leading-relaxed text-gray-800 focus:outline-none"
                  />
                </>
              )}
            </div>
          </div>
        </div>

        <aside className="scrollbar-subtle w-76 border-l border-gray-200 bg-white p-4 overflow-y-auto space-y-2.5">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-gray-400">
            Source Notes
          </div>
          {cards.map((c) => (
            <div
              key={c.id}
              onClick={() => setHighlightedSourceId(c.id)}
              className={`rounded-2xl border p-3 text-xs cursor-pointer transition ${
                highlightedSourceId === c.id
                  ? 'border-sky-700 bg-sky-50/40'
                  : 'border-gray-200 bg-white hover:border-gray-300'
              }`}
            >
              <div className="font-semibold text-gray-900 mb-1">
                {c.title || 'Untitled'}
              </div>
              <p className="text-gray-600 line-clamp-3">{c.body}</p>
            </div>
          ))}
        </aside>
      </div>
    );
  }

  // =========================================================================
  // 2. MAIN SPATIAL THINKING CANVAS
  // =========================================================================
  const visibleCards = cards.filter((c) => {
    if (c.hidden || c.inLibraryOnly) return false;
    if (topTab === 'ai-notes') return Boolean(c.aiGenerated);
    if (topTab === 'pinned') return Boolean(c.pinned);
    if (topTab === 'saved') return Boolean(c.saved);
    if (topTab === 'tags') return Boolean(c.tags && c.tags.length > 0);
    return true;
  });

  const libraryCards = cards.filter((c) => {
    if (libraryFilter === 'captured' && !c.inLibraryOnly) return false;
    if (libraryFilter === 'saved' && !c.saved) return false;
    if (!librarySearch.trim()) return true;
    const q = librarySearch.toLowerCase();
    return (
      c.title.toLowerCase().includes(q) || c.body.toLowerCase().includes(q)
    );
  });

  return (
    <div className="relative h-screen w-screen overflow-hidden bg-[#f9fafb] text-gray-800 font-sans select-none">
      {/* Top Bar: Logo | Center Filter Pills | Right Utilities (resources, search, Library) */}
      {!focusMode && (
        <header className="absolute top-3.5 left-4 right-4 z-30 flex items-center justify-between pointer-events-none">
          {/* Left: Weave Logo */}
          <div className="pointer-events-auto flex items-center gap-2 rounded-full border border-gray-200/90 bg-white/95 px-3.5 py-1.5 shadow-xs backdrop-blur-xs">
            <WeaveLogo />
            <span className="text-sm font-semibold tracking-tight text-gray-900">
              Weave
            </span>
          </div>

          {/* Center: docs · boards · AI Notes · pinned · tags · filters · saved · AI chats */}
          <nav className="pointer-events-auto flex items-center gap-0.5 rounded-full border border-gray-200/90 bg-white/95 px-2 py-1 shadow-xs backdrop-blur-xs text-xs">
            <button
              onClick={() => openDraftStudio()}
              className="rounded-full px-3 py-1 text-gray-600 hover:bg-gray-100 hover:text-gray-900 transition"
            >
              Draft Studio
            </button>
            <button
              onClick={() => {
                setBoardsDrawerOpen((v) => !v);
                setLibraryOpen(false);
              }}
              className={`rounded-full px-3 py-1 transition ${
                boardsDrawerOpen
                  ? 'bg-sky-800 text-white'
                  : 'text-gray-600 hover:bg-gray-100'
              }`}
            >
              boards
            </button>
            {(
              [
                { id: 'all', label: 'all' },
                { id: 'ai-notes', label: 'AI Notes' },
                { id: 'pinned', label: 'pinned' },
                { id: 'tags', label: 'tags' },
                { id: 'saved', label: 'saved' },
                { id: 'ai-chats', label: 'AI chats' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                onClick={() => {
                  setTopTab(tab.id);
                  if (tab.id === 'ai-chats') {
                    const firstBoard = boards[0];
                    setActiveChatScope({
                      id: firstBoard?.id || 'global-scope',
                      title: firstBoard?.title || 'Workspace Context',
                    });
                  }
                }}
                className={`rounded-full px-3 py-1 transition ${
                  topTab === tab.id
                    ? 'bg-sky-800 text-white font-medium'
                    : 'text-gray-600 hover:bg-gray-100'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </nav>

          {/* Right: resources · search · Library */}
          <div className="pointer-events-auto flex items-center gap-1.5 rounded-full border border-gray-200/90 bg-white/95 px-2 py-1 shadow-xs backdrop-blur-xs text-xs">
            <button
              onClick={() => setResourcesOpen((v) => !v)}
              className="flex items-center gap-1 rounded-full px-2.5 py-1 text-gray-700 hover:bg-gray-100"
            >
              <FolderOpen className="w-3.5 h-3.5 text-gray-700" />
              <span>resources</span>
            </button>
            <button
              onClick={() => setSearchOpen(true)}
              className="flex items-center gap-1 rounded-full px-2.5 py-1 text-gray-700 hover:bg-gray-100"
            >
              <Search className="w-3.5 h-3.5 text-gray-700" />
              <span>search</span>
            </button>
            <button
              onClick={() => {
                setLibraryOpen((v) => !v);
                setBoardsDrawerOpen(false);
              }}
              className={`rounded-full px-3 py-1 font-medium transition ${
                libraryOpen
                  ? 'bg-sky-800 text-white'
                  : 'bg-gray-100 text-gray-800 hover:bg-gray-200/80'
              }`}
            >
              Library
            </button>
          </div>
        </header>
      )}

      {/* Left Vertical Creation Rail (Rounded Pills, Dark Gray Icons) */}
      {!focusMode && (
        <aside className="absolute left-4 top-1/2 -translate-y-1/2 z-30 flex flex-col gap-1 rounded-full border border-gray-200/90 bg-white/95 p-1.5 shadow-sm backdrop-blur-xs text-xs">
          <button
            onClick={() => createNote({})}
            className="flex items-center gap-2 rounded-full px-2.5 py-1.5 text-gray-700 hover:bg-gray-100"
            title="New Note"
          >
            <FileText className="w-3.5 h-3.5 text-gray-700" />
            <span className="text-[11px]">note</span>
          </button>

          <button
            onClick={() => imageInputRef.current?.click()}
            className="flex items-center gap-2 rounded-full px-2.5 py-1.5 text-gray-700 hover:bg-gray-100"
            title="Add Image"
          >
            <ImageIcon className="w-3.5 h-3.5 text-gray-700" />
            <span className="text-[11px]">image</span>
          </button>

          <button
            onClick={() =>
              setActiveTool((t) => (t === 'draw' ? 'select' : 'draw'))
            }
            className={`flex items-center gap-2 rounded-full px-2.5 py-1.5 transition ${
              activeTool === 'draw'
                ? 'bg-sky-800 text-white'
                : 'text-gray-700 hover:bg-gray-100'
            }`}
            title="Freehand Draw"
          >
            <Pencil className="w-3.5 h-3.5" />
            <span className="text-[11px]">draw</span>
          </button>

          <button
            onClick={() => createNote({ tint: 'cream', kind: 'highlight' })}
            className="flex items-center gap-2 rounded-full px-2.5 py-1.5 text-gray-700 hover:bg-gray-100"
            title="Highlight Note"
          >
            <Highlighter className="w-3.5 h-3.5 text-gray-700" />
            <span className="text-[11px]">highlight</span>
          </button>

          <button
            onClick={() => createNote({ tint: 'pink', kind: 'annotate' })}
            className="flex items-center gap-2 rounded-full px-2.5 py-1.5 text-gray-700 hover:bg-gray-100"
            title="Quick Annotation"
          >
            <StickyNote className="w-3.5 h-3.5 text-gray-700" />
            <span className="text-[11px]">annotate</span>
          </button>

          <button
            onClick={() =>
              createNote({
                title: 'Citation',
                body: '> ',
                tint: 'sage',
                kind: 'citation',
              })
            }
            className="flex items-center gap-2 rounded-full px-2.5 py-1.5 text-gray-700 hover:bg-gray-100"
            title="Citation Card"
          >
            <Quote className="w-3.5 h-3.5 text-gray-700" />
            <span className="text-[11px]">citation</span>
          </button>

          <button
            onClick={toggleSidePanelVoice}
            className="flex items-center gap-2 rounded-full px-2.5 py-1.5 text-gray-700 hover:bg-gray-100"
            title="Voice Note"
          >
            <Mic className="w-3.5 h-3.5 text-gray-700" />
            <span className="text-[11px]">voice</span>
          </button>

          <input
            ref={imageInputRef}
            type="file"
            accept="image/*"
            onChange={(e) => handleFileUpload(e, false)}
            className="hidden"
          />
        </aside>
      )}

      {/* Infinite Spatial Canvas Surface (Supports Drag-and-Drop from Library + Double-Click Gemini Prompt) */}
      <div
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          const droppedCardId = e.dataTransfer.getData('text/card-id');
          if (!droppedCardId) return;
          const rect = e.currentTarget.getBoundingClientRect();
          updateCard(droppedCardId, {
            inLibraryOnly: false,
            x: (e.clientX - rect.left - pan.x) / zoom - 120,
            y: (e.clientY - rect.top - pan.y) / zoom - 60,
          });
        }}
        onMouseDown={(e) => {
          if (e.target !== e.currentTarget) return;
          setSelectedIds([]);
          setCanvasPromptPos(null);

          if (activeTool === 'draw') {
            const rect = e.currentTarget.getBoundingClientRect();
            const startPt = {
              x: (e.clientX - rect.left - pan.x) / zoom,
              y: (e.clientY - rect.top - pan.y) / zoom,
            };
            const stroke: DrawStroke = {
              id: `stroke-${Date.now()}`,
              points: [startPt],
            };
            activeStrokeRef.current = stroke;
            setStrokes((prev) => [...prev, stroke]);

            const onMove = (ev: MouseEvent) => {
              const pt = {
                x: (ev.clientX - rect.left - pan.x) / zoom,
                y: (ev.clientY - rect.top - pan.y) / zoom,
              };
              setStrokes((prev) =>
                prev.map((s) =>
                  s.id === stroke.id ? { ...s, points: [...s.points, pt] } : s
                )
              );
            };
            const onUp = () => {
              activeStrokeRef.current = null;
              window.removeEventListener('mousemove', onMove);
              window.removeEventListener('mouseup', onUp);
            };
            window.addEventListener('mousemove', onMove);
            window.addEventListener('mouseup', onUp);
            return;
          }

          const startX = e.clientX - pan.x;
          const startY = e.clientY - pan.y;
          const onMove = (ev: MouseEvent) => {
            setPan({ x: ev.clientX - startX, y: ev.clientY - startY });
          };
          const onUp = () => {
            window.removeEventListener('mousemove', onMove);
            window.removeEventListener('mouseup', onUp);
          };
          window.addEventListener('mousemove', onMove);
          window.addEventListener('mouseup', onUp);
        }}
        onDoubleClick={handleCanvasDoubleClick}
        style={{
          backgroundImage:
            'radial-gradient(circle, rgba(107,114,128,0.16) 1px, transparent 1px)',
          backgroundSize: '24px 24px',
        }}
        className="h-full w-full cursor-grab active:cursor-grabbing"
      >
        <div
          style={{
            transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
            transformOrigin: '0 0',
          }}
          className="relative h-full w-full"
        >
          {/* Spatial Boards with Hover/Selection Bar (5 Primary Actions + "..." More) */}
          {boards.map((board) => {
            const isBoardHovered = hoveredBoardId === board.id;
            return (
              <div
                key={board.id}
                onMouseEnter={() => setHoveredBoardId(board.id)}
                onMouseLeave={() => {
                  setHoveredBoardId(null);
                  setBoardMoreId(null);
                }}
                style={{
                  left: board.x,
                  top: board.y,
                  width: board.width,
                  height: board.height,
                }}
                className={`absolute rounded-2xl border border-gray-200/90 p-4 transition ${
                  PASTEL_BG[board.tint || 'default']
                } bg-opacity-55`}
              >
                {/* Board Hover Pill Bar */}
                {isBoardHovered && (
                  <div className="absolute -top-10 left-0 z-30 flex items-center gap-0.5 rounded-full border border-gray-200 bg-white/95 px-2 py-1 shadow-md text-[11px] text-gray-700">
                    <button
                      onClick={() =>
                        setActiveChatScope({ id: board.id, title: board.title })
                      }
                      className="flex items-center gap-1 rounded-full px-2.5 py-1 font-medium text-sky-800 hover:bg-sky-50"
                    >
                      <Sparkles className="w-3.5 h-3.5 text-sky-700" />
                      <span>Ask Gemini</span>
                    </button>
                    <button
                      onClick={() => openDraftStudio(board.id)}
                      className="rounded-full px-2.5 py-1 hover:bg-gray-100"
                    >
                      Open Board
                    </button>
                    <button
                      onClick={() => setLibraryOpen(true)}
                      className="rounded-full px-2.5 py-1 hover:bg-gray-100"
                    >
                      Add Notes
                    </button>
                    <button
                      onClick={() => {
                        setCards((prev) =>
                          prev.map((c) =>
                            selectedIds.includes(c.id)
                              ? {
                                  ...c,
                                  boardId: board.id,
                                  x: board.x + 24,
                                  y: board.y + 56,
                                }
                              : c
                          )
                        );
                      }}
                      className="rounded-full px-2.5 py-1 hover:bg-gray-100"
                    >
                      Add Selected
                    </button>
                    <button
                      onClick={() =>
                        createNote({
                          x: board.x + 24,
                          y: board.y + 56,
                        })
                      }
                      className="rounded-full px-2.5 py-1 hover:bg-gray-100"
                    >
                      New Note
                    </button>

                    {/* Board "..." More */}
                    <div className="relative">
                      <button
                        onClick={() =>
                          setBoardMoreId((v) =>
                            v === board.id ? null : board.id
                          )
                        }
                        className="rounded-full p-1.5 hover:bg-gray-100"
                      >
                        <MoreHorizontal className="w-3.5 h-3.5" />
                      </button>
                      {boardMoreId === board.id && (
                        <div className="absolute right-0 top-8 z-40 w-40 rounded-2xl border border-gray-200 bg-white p-1.5 shadow-xl text-xs text-gray-700">
                          <button
                            onClick={() => {
                              const tag = window.prompt('Board tag:');
                              if (tag?.trim()) {
                                setBoards((prev) =>
                                  prev.map((b) =>
                                    b.id === board.id
                                      ? { ...b, tags: [...(b.tags || []), tag.trim()] }
                                      : b
                                  )
                                );
                              }
                              setBoardMoreId(null);
                            }}
                            className="flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 hover:bg-gray-100"
                          >
                            <Tag className="w-3.5 h-3.5" />
                            <span>Board tags</span>
                          </button>
                          <button
                            onClick={() => {
                              setSearchOpen(true);
                              setBoardMoreId(null);
                            }}
                            className="flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 hover:bg-gray-100"
                          >
                            <Search className="w-3.5 h-3.5" />
                            <span>Search</span>
                          </button>
                          <button
                            onClick={() => {
                              setFocusMode((f) => !f);
                              setBoardMoreId(null);
                            }}
                            className="flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 hover:bg-gray-100"
                          >
                            <Maximize2 className="w-3.5 h-3.5" />
                            <span>Focus</span>
                          </button>
                          <button
                            onClick={() => {
                              setBoards((prev) =>
                                prev.map((b) =>
                                  b.id === board.id ? { ...b, saved: !b.saved } : b
                                )
                              );
                              setBoardMoreId(null);
                            }}
                            className="flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 hover:bg-gray-100"
                          >
                            <Bookmark className="w-3.5 h-3.5" />
                            <span>Save</span>
                          </button>
                          <button
                            onClick={() => {
                              setBoards((prev) =>
                                prev.map((b) =>
                                  b.id === board.id
                                    ? { ...b, pinned: !b.pinned }
                                    : b
                                )
                              );
                              setBoardMoreId(null);
                            }}
                            className="flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 hover:bg-gray-100"
                          >
                            <Pin className="w-3.5 h-3.5" />
                            <span>Pin</span>
                          </button>
                          <button
                            onClick={() => {
                              openDraftStudio(board.id);
                              setBoardMoreId(null);
                            }}
                            className="flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 hover:bg-gray-100"
                          >
                            <Download className="w-3.5 h-3.5" />
                            <span>Export</span>
                          </button>
                          <div className="flex items-center gap-1 px-2.5 py-1.5">
                            {PASTEL_SWATCHES.slice(0, 5).map((sw) => (
                              <button
                                key={sw.id}
                                onClick={() => {
                                  setBoards((prev) =>
                                    prev.map((b) =>
                                      b.id === board.id
                                        ? { ...b, tint: sw.id }
                                        : b
                                    )
                                  );
                                  setBoardMoreId(null);
                                }}
                                className={`h-3.5 w-3.5 rounded-full border border-gray-300 ${sw.dot}`}
                              />
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                )}

                <input
                  type="text"
                  value={board.title}
                  onChange={(e) =>
                    setBoards((prev) =>
                      prev.map((b) =>
                        b.id === board.id ? { ...b, title: e.target.value } : b
                      )
                    )
                  }
                  className="bg-transparent text-xs font-semibold text-gray-600 focus:outline-none"
                />
              </div>
            );
          })}

          {/* Connectors & Freehand Ink SVG Layer */}
          <svg className="pointer-events-none absolute inset-0 h-[4000px] w-[4000px] overflow-visible">
            {edges.map((edge) => {
              const from = cards.find((c) => c.id === edge.fromCardId);
              const to = cards.find((c) => c.id === edge.toCardId);
              if (!from || !to) return null;
              return (
                <line
                  key={edge.id}
                  x1={from.x + (from.width || 272) / 2}
                  y1={from.y + (from.height || 200) / 2}
                  x2={to.x + (to.width || 272) / 2}
                  y2={to.y + (to.height || 200) / 2}
                  stroke="#4b5563"
                  strokeWidth={1.5}
                  strokeDasharray="4 4"
                />
              );
            })}
            {strokes.map((st) => (
              <polyline
                key={st.id}
                fill="none"
                stroke="#374151"
                strokeWidth={2}
                strokeLinecap="round"
                strokeLinejoin="round"
                points={st.points.map((p) => `${p.x},${p.y}`).join(' ')}
              />
            ))}
          </svg>

          {/* Cards */}
          {visibleCards.map((card) => {
            const backlinks = edges.filter(
              (ed) => ed.fromCardId === card.id || ed.toCardId === card.id
            ).length;
            return (
              <div
                key={card.id}
                style={{ left: card.x, top: card.y }}
                className="absolute"
              >
                <CanvasCard
                  card={card}
                  isSelected={selectedIds.includes(card.id)}
                  isMultiSelected={selectedIds.length > 1}
                  isConnectSource={connectSourceId === card.id}
                  backlinkCount={backlinks}
                  onSelect={handleCardMouseDown}
                  onUpdate={updateCard}
                  onDelete={deleteCard}
                  onDuplicate={duplicateCard}
                  onStartConnect={(id) => {
                    setConnectSourceId(id);
                    setActiveTool('connect');
                  }}
                  onOpenCardAI={(id) => {
                    const target = cards.find((c) => c.id === id);
                    setActiveChatScope({
                      id,
                      title: target?.title || 'Note Context',
                    });
                  }}
                  onRunXRay={handleRunXRay}
                  onRunMicroFlow={handleRunMicroFlow}
                  onRunInlineCommand={handleRunInlineCommand}
                />
              </div>
            );
          })}
        </div>
      </div>

      {/* Double-Click Empty Canvas Floating Ask Gemini Prompt */}
      {canvasPromptPos && (
        <form
          onSubmit={handleCanvasPromptSubmit}
          style={{
            left: canvasPromptPos.screenX,
            top: canvasPromptPos.screenY,
          }}
          className="fixed z-40 w-80 rounded-full border border-gray-200 bg-white px-3.5 py-2 shadow-xl flex items-center gap-2"
        >
          <Sparkles className="w-4 h-4 text-sky-700 shrink-0" />
          <input
            autoFocus
            type="text"
            value={canvasPromptInput}
            onChange={(e) => setCanvasPromptInput(e.target.value)}
            placeholder='Generate note, "find ...", or board name...'
            className="flex-1 bg-transparent text-xs text-gray-800 placeholder:text-gray-400 focus:outline-none"
          />
          {canvasPromptBusy ? (
            <span className="text-[10px] text-sky-700">...</span>
          ) : (
            <button
              type="button"
              onClick={() => setCanvasPromptPos(null)}
              className="text-gray-400 hover:text-gray-700"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </form>
      )}

      {/* Bottom-Left Canvas Stats */}
      {!focusMode && (
        <div className="absolute bottom-4 left-4 z-30 rounded-full border border-gray-200/90 bg-white/90 px-3.5 py-1.5 text-[11px] text-gray-500 shadow-xs backdrop-blur-xs">
          {visibleCards.length} notes · {boards.length} boards · {edges.length}{' '}
          links
        </div>
      )}

      {/* Bottom-Center Dock: cursor · pan · lasso · connect · board */}
      <div className="absolute bottom-4 left-1/2 -translate-x-1/2 z-30 flex items-center gap-1 rounded-full border border-gray-200/90 bg-white/95 px-2.5 py-1.5 shadow-md backdrop-blur-xs text-xs">
        {(
          [
            { id: 'select', label: 'cursor', icon: MousePointer2 },
            { id: 'pan', label: 'pan', icon: Hand },
            { id: 'lasso', label: 'lasso', icon: Lasso },
            { id: 'connect', label: 'connect', icon: Spline },
          ] as const
        ).map((t) => {
          const Icon = t.icon;
          const active = activeTool === t.id;
          return (
            <button
              key={t.id}
              onClick={() => {
                setConnectSourceId(null);
                setActiveTool(t.id);
              }}
              className={`flex items-center gap-1.5 rounded-full px-3 py-1.5 transition ${
                active
                  ? 'bg-sky-800 text-white font-medium'
                  : 'text-gray-700 hover:bg-gray-100'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{t.label}</span>
            </button>
          );
        })}

        <button
          onClick={() => createBoard()}
          className="flex items-center gap-1.5 rounded-full px-3 py-1.5 text-gray-700 hover:bg-gray-100 transition"
        >
          <SquareDashed className="w-3.5 h-3.5 text-gray-700" />
          <span>board</span>
        </button>
      </div>

      {/* Bottom-Right Utility Stack: focus · minimap · history · zoom · undo · redo · help · align */}
      <aside className="absolute bottom-4 right-4 z-30 flex flex-col items-end gap-1 rounded-2xl border border-gray-200/90 bg-white/95 p-1.5 shadow-sm backdrop-blur-xs text-[11px] text-gray-700">
        <button
          onClick={() => setFocusMode((f) => !f)}
          className={`flex items-center gap-1.5 rounded-full px-2.5 py-1 ${
            focusMode ? 'bg-sky-800 text-white' : 'hover:bg-gray-100'
          }`}
        >
          <span>focus</span>
          <Maximize2 className="w-3 h-3" />
        </button>

        {!focusMode && (
          <>
            <button
              onClick={() => setMinimapOpen((m) => !m)}
              className="flex items-center gap-1.5 rounded-full px-2.5 py-1 hover:bg-gray-100"
            >
              <span>minimap</span>
            </button>

            <button
              onClick={() => setBoardsDrawerOpen((v) => !v)}
              className="flex items-center gap-1.5 rounded-full px-2.5 py-1 hover:bg-gray-100"
            >
              <span>history ({past.length})</span>
              <History className="w-3 h-3" />
            </button>

            <div className="flex items-center gap-1 px-2 py-0.5">
              <button
                onClick={() => setZoom((z) => Math.max(0.5, +(z - 0.1).toFixed(1)))}
                className="rounded-full p-1 hover:bg-gray-100"
              >
                <ZoomOut className="w-3 h-3" />
              </button>
              <span className="font-mono text-[10px]">
                {Math.round(zoom * 100)}%
              </span>
              <button
                onClick={() => setZoom((z) => Math.min(1.8, +(z + 0.1).toFixed(1)))}
                className="rounded-full p-1 hover:bg-gray-100"
              >
                <ZoomIn className="w-3 h-3" />
              </button>
            </div>

            <button
              onClick={handleUndo}
              disabled={past.length === 0}
              className="flex items-center gap-1.5 rounded-full px-2.5 py-1 hover:bg-gray-100 disabled:opacity-35"
            >
              <span>undo</span>
              <Undo2 className="w-3 h-3" />
            </button>

            <button
              onClick={handleRedo}
              disabled={future.length === 0}
              className="flex items-center gap-1.5 rounded-full px-2.5 py-1 hover:bg-gray-100 disabled:opacity-35"
            >
              <span>redo</span>
              <Redo2 className="w-3 h-3" />
            </button>

            <button
              onClick={() => setHelpOpen((h) => !h)}
              className="flex items-center gap-1.5 rounded-full px-2.5 py-1 hover:bg-gray-100"
            >
              <span>help</span>
              <HelpCircle className="w-3 h-3" />
            </button>

            <button
              onClick={alignToGrid}
              className="flex items-center gap-1.5 rounded-full px-2.5 py-1 hover:bg-gray-100"
            >
              <span>align to grid</span>
              <LayoutGrid className="w-3 h-3" />
            </button>
          </>
        )}
      </aside>

      {/* Right-Hand Canvas Library Drawer (Synced with Chrome Capture Panel + Drag-and-Drop) */}
      {libraryOpen && (
        <aside className="fixed top-16 right-4 bottom-20 z-40 flex w-80 flex-col rounded-2xl border border-gray-200 bg-white shadow-xl">
          <div className="border-b border-gray-100 p-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex flex-1 items-center gap-1.5 rounded-full bg-gray-100 px-3 py-1.5 text-xs">
                <Search className="w-3.5 h-3.5 text-gray-500" />
                <input
                  type="text"
                  value={librarySearch}
                  onChange={(e) => setLibrarySearch(e.target.value)}
                  placeholder="search"
                  className="w-full bg-transparent focus:outline-none"
                />
              </div>
              <button
                onClick={() =>
                  setLibraryFilter((f) =>
                    f === 'all' ? 'captured' : f === 'captured' ? 'saved' : 'all'
                  )
                }
                className="rounded-full border border-gray-200 px-2.5 py-1 text-[11px] text-gray-700 hover:bg-gray-50"
              >
                filter: {libraryFilter}
              </button>
              <button
                onClick={() => setLibraryOpen(false)}
                className="p-1 text-gray-400 hover:text-gray-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <button
              onClick={() => {
                setCards((prev) =>
                  prev.map((c, idx) =>
                    c.inLibraryOnly
                      ? {
                          ...c,
                          inLibraryOnly: false,
                          x: 160 + (idx % 3) * 290,
                          y: 150 + Math.floor(idx / 3) * 220,
                        }
                      : c
                  )
                );
              }}
              className="w-full rounded-full border border-gray-200 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50 transition"
            >
              add all captured notes
            </button>
          </div>

          <div className="scrollbar-subtle flex-1 overflow-y-auto p-3 space-y-2.5">
            {libraryCards.length === 0 ? (
              <p className="py-12 text-center text-xs text-gray-400">
                Captured notes from Chrome appear here. Drag any card onto the
                canvas.
              </p>
            ) : (
              libraryCards.map((c) => (
                <div
                  key={c.id}
                  draggable
                  onDragStart={(e) => e.dataTransfer.setData('text/card-id', c.id)}
                  className={`rounded-2xl border p-3.5 text-xs cursor-grab active:cursor-grabbing ${
                    PASTEL_BG[c.tint || 'default']
                  }`}
                >
                  <div className="font-semibold text-gray-900 mb-1">
                    {c.title || 'Untitled'}
                  </div>
                  <p className="text-gray-600 line-clamp-3 leading-relaxed">
                    {c.body}
                  </p>
                </div>
              ))
            )}
          </div>
        </aside>
      )}

      {/* Right-Hand Boards Drawer (Triggered from top-bar "boards") */}
      {boardsDrawerOpen && (
        <aside className="fixed top-16 right-4 bottom-20 z-40 flex w-76 flex-col rounded-2xl border border-gray-200 bg-white shadow-xl">
          <div className="flex items-center justify-between border-b border-gray-100 p-3.5">
            <span className="text-xs font-semibold text-gray-800">
              Spatial Boards ({boards.length})
            </span>
            <div className="flex items-center gap-1">
              <button
                onClick={() => createBoard()}
                className="rounded-full bg-gray-900 px-2.5 py-1 text-[11px] font-medium text-white"
              >
                + Board
              </button>
              <button
                onClick={() => setBoardsDrawerOpen(false)}
                className="p-1 text-gray-400 hover:text-gray-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="scrollbar-subtle flex-1 overflow-y-auto p-3 space-y-2">
            {boards.length === 0 ? (
              <p className="py-10 text-center text-xs text-gray-400">
                No boards yet. Click + Board or press board in the bottom dock.
              </p>
            ) : (
              boards.map((b) => (
                <div
                  key={b.id}
                  onClick={() => {
                    setPan({ x: -b.x + 140, y: -b.y + 110 });
                    setBoardsDrawerOpen(false);
                  }}
                  className="flex items-center justify-between rounded-2xl border border-gray-200 p-3 text-xs hover:border-sky-700 cursor-pointer"
                >
                  <div className="flex items-center gap-2">
                    <Layers className="w-3.5 h-3.5 text-gray-600" />
                    <span className="font-medium text-gray-900">{b.title}</span>
                  </div>
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      openDraftStudio(b.id);
                    }}
                    className="rounded-full bg-gray-100 px-2 py-0.5 text-[10px] text-gray-700 hover:bg-gray-200"
                  >
                    Draft
                  </button>
                </div>
              ))
            )}
          </div>
        </aside>
      )}

      {/* Resources Tracker Drawer */}
      {resourcesOpen && (
        <aside className="fixed top-16 right-36 z-40 w-76 rounded-2xl border border-gray-200 bg-white p-3.5 shadow-xl text-xs">
          <div className="mb-2.5 flex items-center justify-between">
            <span className="font-semibold text-gray-800">
              Resources ({resources.length})
            </span>
            <button onClick={() => setResourcesOpen(false)}>
              <X className="w-4 h-4 text-gray-400" />
            </button>
          </div>
          {resources.length === 0 ? (
            <p className="text-gray-400 text-[11px]">
              Uploaded PDFs, images, and voice notes will appear here.
            </p>
          ) : (
            <div className="scrollbar-subtle max-h-60 overflow-y-auto space-y-1.5">
              {resources.map((r) => (
                <div
                  key={r.id}
                  className="flex items-center justify-between rounded-xl bg-gray-50 px-3 py-2"
                >
                  <span className="truncate font-medium text-gray-800">
                    {r.name}
                  </span>
                  <span className="text-[10px] uppercase text-gray-400">
                    {r.type}
                  </span>
                </div>
              ))}
            </div>
          )}
        </aside>
      )}

      {/* Global Search Modal */}
      {searchOpen && (
        <div
          onClick={() => setSearchOpen(false)}
          className="fixed inset-0 z-50 flex items-start justify-center bg-black/20 pt-24 backdrop-blur-xs"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl border border-gray-200 bg-white p-3 shadow-2xl"
          >
            <div className="flex items-center gap-2 border-b border-gray-100 pb-2">
              <Search className="w-4 h-4 text-gray-500" />
              <input
                autoFocus
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search notes & boards..."
                className="flex-1 text-xs focus:outline-none"
              />
              <button onClick={() => setSearchOpen(false)}>
                <X className="w-4 h-4 text-gray-400" />
              </button>
            </div>
            <div className="scrollbar-subtle mt-2 max-h-60 overflow-y-auto space-y-1">
              {cards
                .filter(
                  (c) =>
                    c.title.toLowerCase().includes(searchQuery.toLowerCase()) ||
                    c.body.toLowerCase().includes(searchQuery.toLowerCase())
                )
                .map((c) => (
                  <button
                    key={c.id}
                    onClick={() => {
                      updateCard(c.id, { inLibraryOnly: false, hidden: false });
                      setPan({ x: -c.x + 260, y: -c.y + 180 });
                      setSelectedIds([c.id]);
                      setSearchOpen(false);
                    }}
                    className="flex w-full flex-col items-start rounded-xl px-2.5 py-2 text-left hover:bg-gray-100 text-xs"
                  >
                    <span className="font-semibold text-gray-900">
                      {c.title || 'Untitled'}
                    </span>
                    <span className="text-[11px] text-gray-500 line-clamp-1">
                      {c.body}
                    </span>
                  </button>
                ))}
            </div>
          </div>
        </div>
      )}

      {/* Scoped Context Chat Drawer (Board & Note AI Chats) */}
      {activeChatScope && (
        <aside className="fixed bottom-16 right-4 z-40 flex h-88 w-80 flex-col rounded-2xl border border-gray-200 bg-white shadow-2xl">
          <div className="flex items-center justify-between border-b border-gray-100 px-3.5 py-2.5">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-gray-900">
              <Sparkles className="w-3.5 h-3.5 text-sky-700" />
              <span className="truncate max-w-52">{activeChatScope.title}</span>
            </div>
            <button onClick={() => setActiveChatScope(null)}>
              <X className="w-4 h-4 text-gray-400" />
            </button>
          </div>

          <div className="scrollbar-subtle flex-1 overflow-y-auto p-3 space-y-2 text-xs">
            {(chatsByScope[activeChatScope.id] || []).map((m, i) => (
              <div
                key={i}
                className={`rounded-2xl px-3 py-2 leading-relaxed ${
                  m.role === 'user'
                    ? 'bg-sky-800 text-white ml-6'
                    : 'bg-gray-100 text-gray-800 mr-4'
                }`}
              >
                {m.text}
              </div>
            ))}
          </div>

          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!chatInput.trim()) return;
              const q = chatInput.trim();
              setChatInput('');
              const prevMsgs = chatsByScope[activeChatScope.id] || [];
              const nextMsgs = [...prevMsgs, { role: 'user' as const, text: q }];
              setChatsByScope((prev) => ({
                ...prev,
                [activeChatScope.id]: nextMsgs,
              }));
              setChatBusy(true);
              try {
                const { answer } = await runScopedContextChat({
                  question: q,
                  scopeTitle: activeChatScope.title,
                  contextBlocks: cards.map((c) => ({
                    id: c.id,
                    title: c.title,
                    body: c.body,
                  })),
                  history: nextMsgs,
                });
                setChatsByScope((prev) => ({
                  ...prev,
                  [activeChatScope.id]: [
                    ...nextMsgs,
                    { role: 'assistant', text: answer },
                  ],
                }));
              } finally {
                setChatBusy(false);
              }
            }}
            className="border-t border-gray-100 p-2.5 flex items-center gap-1.5"
          >
            <input
              type="text"
              value={chatInput}
              onChange={(e) => setChatInput(e.target.value)}
              placeholder="Ask Gemini within this scope..."
              className="flex-1 rounded-full bg-gray-100 px-3 py-1.5 text-xs focus:outline-none"
            />
            <button
              type="submit"
              disabled={chatBusy}
              className="rounded-full bg-sky-800 p-1.5 text-white"
            >
              <Send className="w-3 h-3" />
            </button>
          </form>
        </aside>
      )}

      {/* Minimap Preview */}
      {minimapOpen && (
        <div className="fixed bottom-16 right-32 z-30 h-32 w-44 rounded-2xl border border-gray-200 bg-white/95 p-2 shadow-md">
          <div className="relative h-full w-full bg-gray-50 rounded-xl overflow-hidden">
            {visibleCards.map((c) => (
              <div
                key={c.id}
                style={{
                  left: `${Math.min(85, Math.max(4, c.x / 18))}%`,
                  top: `${Math.min(85, Math.max(4, c.y / 14))}%`,
                }}
                className="absolute h-2.5 w-3.5 rounded-xs bg-sky-700/60"
              />
            ))}
          </div>
        </div>
      )}

      {/* Keyboard & Shortcut Help Popover */}
      {helpOpen && (
        <div className="fixed bottom-16 right-32 z-40 w-64 rounded-2xl border border-gray-200 bg-white p-3.5 shadow-xl text-xs space-y-1.5 text-gray-700">
          <div className="flex items-center justify-between font-semibold text-gray-900">
            <span>Shortcuts</span>
            <button onClick={() => setHelpOpen(false)}>
              <X className="w-3.5 h-3.5 text-gray-400" />
            </button>
          </div>
          <div>• Double-click canvas: Ask Gemini</div>
          <div>• Type / in note: Markdown & LaTeX</div>
          <div>• Type &gt; in note: Inline AI</div>
          <div>• Drag from Library onto Canvas</div>
        </div>
      )}
    </div>
  );
}

export default App;
