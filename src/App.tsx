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
  Crop,
  Upload,
  Search,
  FolderOpen,
  Maximize2,
  Compass,
  History,
  ZoomIn,
  ZoomOut,
  Undo2,
  Redo2,
  HelpCircle,
  LayoutGrid,
  MoreHorizontal,
  X,
  ArrowLeft,
  ArrowUp,
  ArrowUpRight,
  Download,
  Pin,
  Bookmark,
  Tag,
  Layers,
  Wand2,
  GitBranch,
  ImagePlus,
  Table2,
  Trash2,
  Sparkles,
} from 'lucide-react';
import type {
  AppViewMode,
  CanvasTool,
  CardData,
  ConnectorEdge,
  DrawStroke,
  HighlightZone,
  PastelTint,
  ResourceItem,
  SpatialBoard,
} from './types';
import {
  analyzeUploadedImage,
  distillCapturedText,
  extractKeyPointsFromSource,
  generateInteractiveContainer,
  generateStructuredDiagram,
  generateVisualIllustration,
  runInlineCursorAI,
  runScopedContextChat,
  runSpatialTriangulation,
  synthesizeBoardBrief,
} from './services/aiRouter';
import { extractPdfContentAndVisuals } from './services/pdfExtractor';
import {
  CanvasCard,
  PASTEL_BG,
  PASTEL_SWATCHES,
} from './components/CanvasCard';

declare const chrome:
  | {
      tabs?: {
        create: (opts: { url: string }) => void;
        query: (
          q: { active: boolean; currentWindow: boolean },
          cb: (tabs: { id?: number; url?: string; title?: string }[]) => void
        ) => void;
      };
      scripting?: {
        executeScript: (opts: {
          target: { tabId: number };
          func: (...args: unknown[]) => unknown;
          args?: unknown[];
        }) => Promise<{ result?: unknown }[]>;
      };
      runtime?: {
        getURL: (path: string) => string;
        sendMessage: (
          msg: unknown,
          cb?: (resp: { ok?: boolean; dataUrl?: string; error?: string }) => void
        ) => void;
        onMessage?: {
          addListener: (cb: (msg: Record<string, unknown>) => void) => void;
          removeListener: (cb: (msg: Record<string, unknown>) => void) => void;
        };
      };
      storage?: {
        local?: {
          get: (
            keys: string[],
            cb: (items: Record<string, unknown>) => void
          ) => void;
          set: (items: Record<string, unknown>) => void;
        };
        onChanged?: {
          addListener: (
            cb: (
              changes: Record<string, { newValue?: unknown }>,
              areaName: string
            ) => void
          ) => void;
          removeListener: (
            cb: (
              changes: Record<string, { newValue?: unknown }>,
              areaName: string
            ) => void
          ) => void;
        };
      };
    }
  | undefined;

const STORAGE_KEY = 'weave_workspace_v4';
const CHANNEL_NAME = 'weave_sync_channel_v4';

// Zero-Overlap + Spatial Board Containment Solver
function resolveSpatialLayout(
  items: CardData[],
  boards: SpatialBoard[],
  pinnedId?: string
): { cards: CardData[]; boards: SpatialBoard[] } {
  const nextCards = items.map((c) => ({ ...c }));
  const nextBoards = boards.map((b) => ({ ...b }));
  const gap = 20;

  // 1. Keep board-bound cards strictly inside their Spatial Board & auto-expand board
  nextCards.forEach((c) => {
    if (!c.boardId || c.hidden || c.inCaptureStream) return;
    const b = nextBoards.find((board) => board.id === c.boardId);
    if (!b) return;
    const cw = c.width || 276;
    const ch = c.height || 200;
    c.x = Math.max(b.x + 20, c.x);
    c.y = Math.max(b.y + 48, c.y);
    if (c.x + cw + 20 > b.x + b.width) {
      b.width = c.x + cw + 20 - b.x;
    }
    if (c.y + ch + 20 > b.y + b.height) {
      b.height = c.y + ch + 20 - b.y;
    }
  });

  // 2. Push overlapping cards apart cleanly
  for (let pass = 0; pass < 8; pass++) {
    let moved = false;
    for (let i = 0; i < nextCards.length; i++) {
      for (let j = i + 1; j < nextCards.length; j++) {
        const a = nextCards[i];
        const b = nextCards[j];
        if (a.hidden || b.hidden || a.inCaptureStream || b.inCaptureStream) {
          continue;
        }
        const aw = a.width || 276;
        const ah = a.height || 200;
        const bw = b.width || 276;
        const bh = b.height || 200;

        const overlapX = Math.min(a.x + aw + gap, b.x + bw + gap) - Math.max(a.x, b.x);
        const overlapY = Math.min(a.y + ah + gap, b.y + bh + gap) - Math.max(a.y, b.y);

        if (overlapX > 0 && overlapY > 0) {
          moved = true;
          const target = b.id === pinnedId ? a : b;
          if (overlapX < overlapY) {
            target.x += overlapX;
          } else {
            target.y += overlapY;
          }

          if (target.boardId) {
            const parent = nextBoards.find((bd) => bd.id === target.boardId);
            if (parent) {
              parent.width = Math.max(
                parent.width,
                target.x + (target.width || 276) + 20 - parent.x
              );
              parent.height = Math.max(
                parent.height,
                target.y + (target.height || 200) + 20 - parent.y
              );
            }
          }
        }
      }
    }
    if (!moved) break;
  }

  return { cards: nextCards, boards: nextBoards };
}

const WeaveLogo: React.FC = () => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    className="w-5 h-5 text-gray-800 shrink-0"
  >
    <path
      d="M4 7C7.5 7 8.5 17 12 17C15.5 7 16.5 7 20 7"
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

  const [viewMode, setViewMode] = useState<AppViewMode>(initialMode);
  const [cards, setCards] = useState<CardData[]>([]);
  const [boards, setBoards] = useState<SpatialBoard[]>([]);
  const [edges, setEdges] = useState<ConnectorEdge[]>([]);
  const [strokes, setStrokes] = useState<DrawStroke[]>([]);
  const [highlights, setHighlights] = useState<HighlightZone[]>([]);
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
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [selectedBoardId, setSelectedBoardId] = useState<string | null>(null);
  const [connectSourceId, setConnectSourceId] = useState<string | null>(null);
  const [lassoBox, setLassoBox] = useState<{
    x: number;
    y: number;
    w: number;
    h: number;
  } | null>(null);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [zoom, setZoom] = useState(1);
  const [isSmoothMotion, setIsSmoothMotion] = useState(false);
  const [focusMode, setFocusMode] = useState(false);

  // Docked Right Side Panels (Separate Chrome Captures vs Library)
  const [rightPanel, setRightPanel] = useState<'none' | 'captures' | 'library'>('none');
  const [panelSearch, setPanelSearch] = useState('');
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

  // Scoped Context Chats
  const [activeChatScope, setActiveChatScope] = useState<{
    id: string;
    title: string;
  } | null>(null);
  const [chatsByScope, setChatsByScope] = useState<
    Record<string, { role: 'user' | 'assistant'; text: string }[]>
  >({});
  const [chatInput, setChatInput] = useState('');
  const [chatBusy, setChatBusy] = useState(false);

  // Side Panel Capture Staging State
  const [spText, setSpText] = useState('');
  const [spStagedSnips, setSpStagedSnips] = useState<
    { id: string; text: string; sourceTitle: string; sourceUrl?: string }[]
  >([]);
  const [spStagedImages, setSpStagedImages] = useState<
    { id: string; dataUrl: string; caption: string }[]
  >([]);
  const [spPenListening, setSpPenListening] = useState(false);
  const [spSelectedId, setSpSelectedId] = useState<string | null>(null);
  const [spGeminiInput, setSpGeminiInput] = useState('');
  const [spStatusLabel, setSpStatusLabel] = useState<string | null>(null);
  const [spBusy, setSpBusy] = useState(false);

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

  const htmlCanvasRef = useRef(null as HTMLCanvasElement | null);
  const isRemoteSyncRef = useRef(false);
  const channelRef = useRef(null as BroadcastChannel | null);
  const imageInputRef = useRef(null as HTMLInputElement | null);
  const uploadInputRef = useRef(null as HTMLInputElement | null);

  // Load persisted workspace
  useEffect(() => {
    const applyState = (parsed: Record<string, unknown>) => {
      if (Array.isArray(parsed.cards)) setCards(parsed.cards as CardData[]);
      if (Array.isArray(parsed.boards)) setBoards(parsed.boards as SpatialBoard[]);
      if (Array.isArray(parsed.edges)) setEdges(parsed.edges as ConnectorEdge[]);
      if (Array.isArray(parsed.resources)) {
        setResources(parsed.resources as ResourceItem[]);
      }
    };

    if (chrome?.storage?.local) {
      chrome.storage.local.get([STORAGE_KEY], (res) => {
        if (res?.[STORAGE_KEY]) {
          applyState(res[STORAGE_KEY] as Record<string, unknown>);
        }
      });
    } else {
      try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (raw) applyState(JSON.parse(raw));
      } catch {
        // Ignore parse error
      }
    }
  }, []);

  // Cross-tab & Chrome Side Panel Sync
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

    const onChromeStorage = (
      changes: Record<string, { newValue?: unknown }>,
      area: string
    ) => {
      if (area === 'local' && changes[STORAGE_KEY]?.newValue) {
        const next = changes[STORAGE_KEY].newValue as Record<string, unknown>;
        isRemoteSyncRef.current = true;
        if (Array.isArray(next.cards)) setCards(next.cards as CardData[]);
        if (Array.isArray(next.boards)) setBoards(next.boards as SpatialBoard[]);
        if (Array.isArray(next.edges)) setEdges(next.edges as ConnectorEdge[]);
        if (Array.isArray(next.resources)) {
          setResources(next.resources as ResourceItem[]);
        }
      }
    };

    chrome?.storage?.onChanged?.addListener(onChromeStorage);

    const onRuntimeMsg = (msg: Record<string, unknown>) => {
      if (msg.type === 'WEAVE_PEN_CAPTURED' && typeof msg.text === 'string') {
        const selectedText = msg.text.trim();
        if (!selectedText) return;
        setSpStagedSnips((prev) => [
          ...prev,
          {
            id: `snip-${Date.now()}`,
            text: selectedText,
            sourceTitle: String(msg.title || 'Web Selection'),
            sourceUrl: String(msg.url || ''),
          },
        ]);
      }

      if (msg.type === 'WEAVE_SNAP_CAPTURED' && typeof msg.dataUrl === 'string') {
        setSpStagedImages((prev) => [
          ...prev,
          {
            id: `snap-${Date.now()}`,
            dataUrl: msg.dataUrl as string,
            caption: String(msg.title || 'Page Snap'),
          },
        ]);
      }
    };

    chrome?.runtime?.onMessage?.addListener(onRuntimeMsg);

    return () => {
      bc.close();
      chrome?.storage?.onChanged?.removeListener(onChromeStorage);
      chrome?.runtime?.onMessage?.removeListener(onRuntimeMsg);
    };
  }, []);

  useEffect(() => {
    if (isRemoteSyncRef.current) {
      isRemoteSyncRef.current = false;
      return;
    }
    const payload = { cards, boards, edges, resources };
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
      channelRef.current?.postMessage({ type: 'SYNC_STATE', ...payload });
      chrome?.storage?.local?.set({ [STORAGE_KEY]: payload });
    } catch {
      // Ignore quota errors
    }
  }, [cards, boards, edges, resources]);

  // Escape key closes double-tap prompt or modals
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setCanvasPromptPos(null);
        setSearchOpen(false);
        setHelpOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // HTML5 <canvas> Renderer
  useEffect(() => {
    if (viewMode !== 'canvas') return;
    const canvas = htmlCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    const width = window.innerWidth;
    const height = window.innerHeight;
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, width, height);

    const spacing = 24 * zoom;
    const offsetX = ((pan.x % spacing) + spacing) % spacing;
    const offsetY = ((pan.y % spacing) + spacing) % spacing;
    ctx.fillStyle = 'rgba(107, 114, 128, 0.22)';
    for (let x = offsetX; x < width; x += spacing) {
      for (let y = offsetY; y < height; y += spacing) {
        ctx.beginPath();
        ctx.arc(x, y, 1, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    ctx.translate(pan.x, pan.y);
    ctx.scale(zoom, zoom);

    highlights.forEach((hz) => {
      ctx.fillStyle = 'rgba(245, 235, 214, 0.55)';
      ctx.strokeStyle = 'rgba(156, 163, 175, 0.45)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(hz.x, hz.y, hz.width, hz.height, 14);
      ctx.fill();
      ctx.stroke();
    });

    edges.forEach((edge) => {
      const from = cards.find((c) => c.id === edge.fromCardId);
      const to = cards.find((c) => c.id === edge.toCardId);
      if (!from || !to) return;
      const x1 = from.x + (from.width || 276) / 2;
      const y1 = from.y + (from.height || 200) / 2;
      const x2 = to.x + (to.width || 276) / 2;
      const y2 = to.y + (to.height || 200) / 2;
      const cx = (x1 + x2) / 2;

      ctx.strokeStyle = '#4b5563';
      ctx.lineWidth = 1.6;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.bezierCurveTo(cx, y1, cx, y2, x2, y2);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.fillStyle = '#374151';
      ctx.beginPath();
      ctx.arc(x1, y1, 3, 0, Math.PI * 2);
      ctx.arc(x2, y2, 3, 0, Math.PI * 2);
      ctx.fill();
    });

    strokes.forEach((st) => {
      if (st.points.length < 2) return;
      ctx.strokeStyle = '#374151';
      ctx.lineWidth = 2;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(st.points[0].x, st.points[0].y);
      for (let i = 1; i < st.points.length; i++) {
        ctx.lineTo(st.points[i].x, st.points[i].y);
      }
      ctx.stroke();
    });

    if (lassoBox) {
      ctx.fillStyle = 'rgba(55, 65, 81, 0.08)';
      ctx.strokeStyle = '#374151';
      ctx.lineWidth = 1.25;
      ctx.setLineDash([4, 3]);
      ctx.strokeRect(lassoBox.x, lassoBox.y, lassoBox.w, lassoBox.h);
      ctx.fillRect(lassoBox.x, lassoBox.y, lassoBox.w, lassoBox.h);
      ctx.setLineDash([]);
    }

    ctx.restore();
  }, [viewMode, pan, zoom, edges, strokes, highlights, lassoBox, cards]);

  const animateViewportTo = (nextPan: { x: number; y: number }, nextZoom = zoom) => {
    setIsSmoothMotion(true);
    setPan(nextPan);
    setZoom(nextZoom);
    setTimeout(() => setIsSmoothMotion(false), 320);
  };

  // Trackpad Pinch-to-Zoom & Wheel Pan/Zoom
  const handleCanvasWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    if (target.closest('[data-weave-ui="true"]')) return;

    e.preventDefault();
    if (e.ctrlKey || e.metaKey) {
      const rect = e.currentTarget.getBoundingClientRect();
      const pointerX = e.clientX - rect.left;
      const pointerY = e.clientY - rect.top;
      const worldX = (pointerX - pan.x) / zoom;
      const worldY = (pointerY - pan.y) / zoom;

      const factor = e.deltaY < 0 ? 1.08 : 0.92;
      const nextZoom = Math.min(2.2, Math.max(0.35, +(zoom * factor).toFixed(3)));
      setZoom(nextZoom);
      setPan({
        x: pointerX - worldX * nextZoom,
        y: pointerY - worldY * nextZoom,
      });
    } else {
      setPan((p) => ({
        x: p.x - e.deltaX,
        y: p.y - e.deltaY,
      }));
    }
  };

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

  const enforceSpatialLayout = (pinnedId?: string) => {
    setIsSmoothMotion(true);
    const resolved = resolveSpatialLayout(cards, boards, pinnedId);
    setCards(resolved.cards);
    setBoards(resolved.boards);
    setTimeout(() => setIsSmoothMotion(false), 260);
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
    const copyId = `card-${Date.now()}`;
    const resolved = resolveSpatialLayout(
      [
        ...cards,
        {
          ...src,
          id: copyId,
          x: src.x + 296,
          y: src.y,
          createdAt: Date.now(),
          updatedAt: Date.now(),
        },
      ],
      boards,
      copyId
    );
    setCards(resolved.cards);
    setBoards(resolved.boards);
  };

  const createNote = (params: {
    x?: number;
    y?: number;
    title?: string;
    body?: string;
    tint?: PastelTint;
    kind?: CardData['kind'];
    inCaptureStream?: boolean;
  }) => {
    pushHistory();
    const newId = `card-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;
    const newCard: CardData = {
      id: newId,
      title: params.title ?? '',
      body: params.body ?? '',
      kind: params.kind ?? 'note',
      x: params.x ?? 220 - pan.x,
      y: params.y ?? 150 - pan.y,
      width: 276,
      height: 200,
      tint: params.tint ?? 'default',
      inCaptureStream: params.inCaptureStream,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    const resolved = resolveSpatialLayout([newCard, ...cards], boards, newId);
    setCards(resolved.cards);
    setBoards(resolved.boards);
    setSelectedIds([newId]);
    setSelectedBoardId(null);
    return newCard;
  };

  const createBoard = (x?: number, y?: number, title = 'Untitled Board') => {
    pushHistory();
    const b: SpatialBoard = {
      id: `board-${Date.now()}`,
      title,
      x: x ?? 200 - pan.x,
      y: y ?? 130 - pan.y,
      width: 620,
      height: 440,
      tint: 'default',
    };
    setBoards((prev) => [...prev, b]);
    setSelectedBoardId(b.id);
    setSelectedIds([]);
    return b;
  };

  const alignToGrid = () => {
    pushHistory();
    setIsSmoothMotion(true);
    const cols = 3;
    let visibleIdx = 0;
    const nextCards = cards.map((c) => {
      if (c.hidden || c.inCaptureStream) return c;
      const pos = {
        x: 140 + (visibleIdx % cols) * 300,
        y: 120 + Math.floor(visibleIdx / cols) * 230,
      };
      visibleIdx++;
      return { ...c, ...pos };
    });
    const resolved = resolveSpatialLayout(nextCards, boards);
    setCards(resolved.cards);
    setBoards(resolved.boards);
    setTimeout(() => setIsSmoothMotion(false), 300);
  };

  const groupSelectedIntoBoard = () => {
    const chosen = cards.filter((c) => selectedIds.includes(c.id));
    if (chosen.length === 0) return;
    pushHistory();
    setIsSmoothMotion(true);
    const cols = Math.min(3, Math.max(2, Math.ceil(Math.sqrt(chosen.length))));
    const baseX = Math.min(...chosen.map((c) => c.x));
    const baseY = Math.min(...chosen.map((c) => c.y));
    const boardW = cols * 296 + 36;
    const rows = Math.ceil(chosen.length / cols);
    const boardH = rows * 224 + 68;

    const newBoard: SpatialBoard = {
      id: `board-${Date.now()}`,
      title: 'Spatial Board',
      x: baseX,
      y: baseY,
      width: boardW,
      height: boardH,
      tint: 'default',
    };
    const nextBoards = [...boards, newBoard];

    const idToSlot = new Map<string, { x: number; y: number }>();
    chosen.forEach((c, idx) => {
      idToSlot.set(c.id, {
        x: baseX + 24 + (idx % cols) * 296,
        y: baseY + 52 + Math.floor(idx / cols) * 224,
      });
    });

    const nextCards = cards.map((c) => {
      const slot = idToSlot.get(c.id);
      return slot ? { ...c, ...slot, boardId: newBoard.id } : c;
    });

    const resolved = resolveSpatialLayout(nextCards, nextBoards);
    setBoards(resolved.boards);
    setCards(resolved.cards);
    setSelectedIds([]);
    setSelectedBoardId(newBoard.id);
    setTimeout(() => setIsSmoothMotion(false), 300);
  };

  const generateFromSelectedNotes = async (kind: 'diagram' | 'image') => {
    const chosen = cards.filter((c) => selectedIds.includes(c.id));
    if (chosen.length === 0) return;
    const combined = chosen.map((c) => `${c.title}: ${c.body}`).join('\n\n');
    const rightEdge = Math.max(...chosen.map((c) => c.x + (c.width || 276))) + 28;
    const topEdge = Math.min(...chosen.map((c) => c.y));

    const sk = createNote({
      x: rightEdge,
      y: topEdge,
      title: kind === 'diagram' ? 'Synthesizing diagram...' : 'Generating visual...',
      body: '',
      tint: 'cream',
    });
    updateCard(sk.id, { isSkeleton: true });

    if (kind === 'diagram') {
      const diag = await generateStructuredDiagram(combined);
      updateCard(sk.id, {
        title: diag.title,
        body: '',
        kind: 'diagram',
        diagramNodes: diag.nodes,
        isSkeleton: false,
        aiGenerated: true,
        inferenceSource: diag.source,
      });
    } else {
      const vis = await generateVisualIllustration(
        chosen[0]?.title || combined.slice(0, 80)
      );
      updateCard(sk.id, {
        title: vis.title,
        body: vis.caption,
        kind: 'image',
        imageUrl: vis.imageUrl,
        isSkeleton: false,
        aiGenerated: true,
        inferenceSource: vis.source,
      });
    }
    enforceSpatialLayout(sk.id);
  };

  const connectAllSelected = () => {
    if (selectedIds.length < 2) return;
    pushHistory();
    const newEdges: ConnectorEdge[] = [];
    for (let i = 0; i < selectedIds.length - 1; i++) {
      newEdges.push({
        id: `edge-${Date.now()}-${i}`,
        fromCardId: selectedIds[i],
        toCardId: selectedIds[i + 1],
      });
    }
    setEdges((prev) => [...prev, ...newEdges]);
  };

  const createDraftCardInBoard = async (board: SpatialBoard) => {
    const boardCards = cards.filter(
      (c) =>
        !c.inCaptureStream &&
        c.kind !== 'draft' &&
        (c.boardId === board.id ||
          (c.x >= board.x - 30 &&
            c.x <= board.x + board.width &&
            c.y >= board.y - 30 &&
            c.y <= board.y + board.height))
    );
    const sourceSet = boardCards.length
      ? boardCards
      : cards.filter((c) => !c.inCaptureStream).slice(0, 4);

    setBoards((prev) =>
      prev.map((b) =>
        b.id === board.id ? { ...b, height: Math.max(b.height, 580) } : b
      )
    );

    const draftCard = createNote({
      x: board.x + 24,
      y: board.y + board.height - 220,
      title: `${board.title} — Draft`,
      body: 'Synthesizing board notes and visuals...',
      kind: 'draft',
      tint: 'cream',
    });
    updateCard(draftCard.id, { boardId: board.id, isSkeleton: true });

    const res = await synthesizeBoardBrief({
      boardTitle: board.title,
      cards: sourceSet,
    });

    const embeddedImages = sourceSet
      .filter((c) => Boolean(c.imageUrl))
      .map((c) => ({
        url: c.imageUrl as string,
        caption: c.title || 'Captured figure',
      }));

    updateCard(draftCard.id, {
      body: res.markdown.replace(/[#*]/g, '').slice(0, 260) + '...',
      attachedImages: embeddedImages,
      draftMarkdown: res.markdown,
      draftCitations: res.citations,
      isSkeleton: false,
      aiGenerated: true,
      inferenceSource: res.source,
    });
    enforceSpatialLayout(draftCard.id);
  };

  const handleRunCardAction = async (
    cardId: string,
    cmd:
      | 'summarize'
      | 'continue'
      | 'counter'
      | 'questions'
      | 'latex'
      | 'diagram'
      | 'image'
      | 'interactive'
  ) => {
    const c = cards.find((item) => item.id === cardId);
    if (!c) return;
    const text = c.body || c.title;

    if (cmd === 'diagram') {
      const diag = await generateStructuredDiagram(text);
      updateCard(cardId, {
        diagramNodes: diag.nodes,
        aiGenerated: true,
        inferenceSource: diag.source,
      });
      return;
    }

    if (cmd === 'image') {
      const vis = await generateVisualIllustration(text);
      updateCard(cardId, {
        imageUrl: vis.imageUrl,
        showMediaPlaceholder: false,
        aiGenerated: true,
        inferenceSource: vis.source,
      });
      return;
    }

    if (cmd === 'interactive') {
      const widgetRes = await generateInteractiveContainer(text);
      updateCard(cardId, {
        interactiveData: widgetRes.widget,
        aiGenerated: true,
        inferenceSource: widgetRes.source,
      });
      return;
    }

    const { output, source } = await runInlineCursorAI({
      command: cmd,
      text,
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

  // =========================================================================
  // CHROME SIDE PANEL CAPTURE ACTIONS
  // =========================================================================
  const toggleWebpagePen = () => {
    const next = !spPenListening;
    setSpPenListening(next);
    if (!chrome?.tabs?.query || !chrome?.scripting?.executeScript) return;

    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      const tabId = tabs[0]?.id;
      if (!tabId) return;
      chrome.scripting?.executeScript({
        target: { tabId },
        args: [next],
        func: (enabled: unknown) => {
          const w = window as unknown as {
            __weavePenHandler?: () => void;
            __weavePenBanner?: HTMLElement;
          };
          if (w.__weavePenHandler) {
            document.removeEventListener('mouseup', w.__weavePenHandler);
            delete w.__weavePenHandler;
          }
          if (w.__weavePenBanner) {
            w.__weavePenBanner.remove();
            delete w.__weavePenBanner;
          }
          if (enabled) {
            const banner = document.createElement('div');
            banner.textContent = 'Weave Pen active — select any text on this page';
            banner.style.cssText =
              'position:fixed;bottom:16px;right:16px;z-index:2147483647;background:#1f2937;color:#fff;font:12px/1.4 sans-serif;padding:8px 14px;border-radius:9999px;box-shadow:0 4px 14px rgba(0,0,0,0.2);';
            document.body.appendChild(banner);
            w.__weavePenBanner = banner;

            w.__weavePenHandler = () => {
              const sel = window.getSelection()?.toString().trim();
              if (sel && sel.length > 2) {
                chrome?.runtime?.sendMessage({
                  type: 'WEAVE_PEN_CAPTURED',
                  text: sel,
                  title: document.title,
                  url: window.location.href,
                });
              }
            };
            document.addEventListener('mouseup', w.__weavePenHandler);
          }
        },
      });
    });
  };

  const triggerWebpageSnap = () => {
    if (
      !chrome?.runtime?.sendMessage ||
      !chrome?.tabs?.query ||
      !chrome?.scripting?.executeScript
    ) {
      uploadInputRef.current?.click();
      return;
    }

    setSpStatusLabel('Drag on page to crop...');
    chrome.runtime.sendMessage({ type: 'WEAVE_CAPTURE_VISIBLE_TAB' }, (resp) => {
      if (!resp?.ok || !resp.dataUrl) {
        setSpStatusLabel(null);
        return;
      }
      const fullShot = resp.dataUrl;
      chrome.tabs?.query({ active: true, currentWindow: true }, (tabs) => {
        const tabId = tabs[0]?.id;
        if (!tabId) {
          setSpStatusLabel(null);
          return;
        }
        chrome.scripting?.executeScript({
          target: { tabId },
          args: [fullShot, tabs[0]?.title || 'Page Snap'],
          func: (shotUrl: unknown, pageTitle: unknown) => {
            const existing = document.getElementById('__weave_snap_overlay');
            if (existing) existing.remove();

            const overlay = document.createElement('div');
            overlay.id = '__weave_snap_overlay';
            overlay.style.cssText =
              'position:fixed;inset:0;z-index:2147483647;cursor:crosshair;background:rgba(17,24,39,0.25);';
            const box = document.createElement('div');
            box.style.cssText =
              'position:fixed;border:1.5px solid #ffffff;background:rgba(255,255,255,0.12);pointer-events:none;display:none;';
            overlay.appendChild(box);
            document.body.appendChild(overlay);

            let sx = 0;
            let sy = 0;
            let dragging = false;

            overlay.onmousedown = (e) => {
              dragging = true;
              sx = e.clientX;
              sy = e.clientY;
              box.style.display = 'block';
              box.style.left = `${sx}px`;
              box.style.top = `${sy}px`;
              box.style.width = '0px';
              box.style.height = '0px';
            };
            overlay.onmousemove = (e) => {
              if (!dragging) return;
              const x = Math.min(sx, e.clientX);
              const y = Math.min(sy, e.clientY);
              const w = Math.abs(e.clientX - sx);
              const h = Math.abs(e.clientY - sy);
              box.style.left = `${x}px`;
              box.style.top = `${y}px`;
              box.style.width = `${w}px`;
              box.style.height = `${h}px`;
            };
            overlay.onmouseup = (e) => {
              dragging = false;
              const x = Math.min(sx, e.clientX);
              const y = Math.min(sy, e.clientY);
              const w = Math.abs(e.clientX - sx);
              const h = Math.abs(e.clientY - sy);
              overlay.remove();
              if (w < 10 || h < 10) return;

              const img = new Image();
              img.onload = () => {
                const scaleX = img.width / window.innerWidth;
                const scaleY = img.height / window.innerHeight;
                const c = document.createElement('canvas');
                c.width = w * scaleX;
                c.height = h * scaleY;
                const ctx = c.getContext('2d');
                ctx?.drawImage(
                  img,
                  x * scaleX,
                  y * scaleY,
                  w * scaleX,
                  h * scaleY,
                  0,
                  0,
                  c.width,
                  c.height
                );
                chrome?.runtime?.sendMessage({
                  type: 'WEAVE_SNAP_CAPTURED',
                  dataUrl: c.toDataURL('image/png'),
                  title: String(pageTitle),
                });
              };
              img.src = String(shotUrl);
            };
          },
        });
        setSpStatusLabel(null);
      });
    });
  };

  const commitSidePanelComposer = async (useGemini: boolean) => {
    const manualText = spText.trim();
    const snipsText = spStagedSnips.map((s) => `- ${s.text}`).join('\n');
    const combinedRaw = [manualText, snipsText].filter(Boolean).join('\n\n');
    if (!combinedRaw && spStagedImages.length === 0) return;

    const firstSource =
      spStagedSnips[0]?.sourceTitle || spStagedImages[0]?.caption || 'Capture Note';
    const firstUrl = spStagedSnips[0]?.sourceUrl;
    const primaryImage = spStagedImages[0]?.dataUrl;
    const extraImages = spStagedImages.slice(1).map((img) => ({
      url: img.dataUrl,
      caption: img.caption,
    }));

    setSpText('');
    setSpStagedSnips([]);
    setSpStagedImages([]);

    if (!useGemini) {
      const created = createNote({
        title: firstSource.slice(0, 48),
        body: combinedRaw || 'Captured visual note',
        tint: 'cream',
        inCaptureStream: true,
      });
      updateCard(created.id, {
        sourceUrl: firstUrl,
        sourceLabel: firstSource,
        imageUrl: primaryImage,
        attachedImages: extraImages.length ? extraImages : undefined,
      });
      setSpSelectedId(created.id);
      return;
    }

    setSpBusy(true);
    const sk = createNote({
      title: 'Synthesizing note...',
      body: '',
      tint: 'cream',
      inCaptureStream: true,
    });
    updateCard(sk.id, { isSkeleton: true });

    try {
      let finalTitle = firstSource.slice(0, 48);
      let finalBody = combinedRaw;

      if (combinedRaw) {
        const res = await distillCapturedText(combinedRaw, firstSource);
        finalTitle = res.title;
        finalBody = res.body;
      } else if (primaryImage) {
        const imgRes = await analyzeUploadedImage({
          dataUrl: primaryImage,
          fileName: firstSource,
        });
        finalTitle = imgRes.title;
        finalBody = imgRes.body;
      }

      updateCard(sk.id, {
        title: finalTitle,
        body: finalBody,
        imageUrl: primaryImage,
        attachedImages: extraImages.length ? extraImages : undefined,
        sourceUrl: firstUrl,
        sourceLabel: firstSource,
        isSkeleton: false,
        aiGenerated: true,
        inferenceSource: 'ON_DEVICE',
      });
      setSpSelectedId(sk.id);
    } finally {
      setSpBusy(false);
    }
  };

  const handlePdfOrUpload = async (
    e: React.ChangeEvent<HTMLInputElement>,
    inCaptureStream = true
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setSpBusy(true);

    if (chrome?.tabs?.query && chrome?.scripting?.executeScript) {
      chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
        const tabId = tabs[0]?.id;
        if (!tabId) return;
        chrome.scripting?.executeScript({
          target: { tabId },
          func: () => {
            let step = 0;
            const timer = setInterval(() => {
              window.scrollBy({ top: 380, behavior: 'smooth' });
              step++;
              if (step >= 5) clearInterval(timer);
            }, 400);
          },
        });
      });
    }

    try {
      if (file.type.startsWith('image/')) {
        const reader = new FileReader();
        reader.onload = async () => {
          const dataUrl = String(reader.result || '');
          const note = createNote({
            title: 'Analyzing image...',
            body: '',
            kind: 'image',
            inCaptureStream,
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
              anchor: 'Image',
              cardId: note.id,
              addedAt: Date.now(),
            },
            ...prev,
          ]);
        };
        reader.readAsDataURL(file);
        return;
      }

      if (file.name.toLowerCase().endsWith('.pdf')) {
        const sk = createNote({
          title: `Reading ${file.name}...`,
          body: '',
          inCaptureStream,
        });
        updateCard(sk.id, { isSkeleton: true });

        const extracted = await extractPdfContentAndVisuals(file, (pg, total) => {
          setSpStatusLabel(`Scanning page ${pg} of ${total}...`);
        });

        setSpStatusLabel('Distilling key points...');
        const points = await extractKeyPointsFromSource({
          sourceText: extracted.fullText,
          sourceLabel: file.name,
        });

        setCards((prev) => prev.filter((c) => c.id !== sk.id));

        points.forEach((pt, idx) => {
          const preview = extracted.pagePreviews[idx];
          const note = createNote({
            title: pt.title,
            body: pt.body,
            tint: idx % 2 === 0 ? 'cream' : 'sky',
            inCaptureStream,
          });
          updateCard(note.id, {
            imageUrl: preview?.dataUrl,
            sourceLabel: `${file.name} · p. ${preview?.pageNum || idx + 1}`,
            aiGenerated: true,
            inferenceSource: 'ON_DEVICE',
          });
        });

        setResources((prev) => [
          {
            id: `res-${Date.now()}`,
            name: file.name,
            type: 'pdf',
            anchor: `${extracted.pageCount} pages`,
            addedAt: Date.now(),
          },
          ...prev,
        ]);
      } else {
        const plain = await file.text();
        const points = await extractKeyPointsFromSource({
          sourceText: plain,
          sourceLabel: file.name,
        });
        points.forEach((pt, idx) => {
          const note = createNote({
            title: pt.title,
            body: pt.body,
            tint: idx % 2 === 0 ? 'cream' : 'sage',
            inCaptureStream,
          });
          updateCard(note.id, { sourceLabel: file.name, aiGenerated: true });
        });
      }
    } finally {
      setSpStatusLabel(null);
      setSpBusy(false);
      e.target.value = '';
    }
  };

  const handleSidePanelAskGemini = async (e: React.FormEvent) => {
    e.preventDefault();
    const query = spGeminiInput.trim();
    if (!query) return;
    setSpGeminiInput('');
    setSpBusy(true);

    const sk = createNote({ title: 'Thinking...', body: '', inCaptureStream: true });
    updateCard(sk.id, { isSkeleton: true });

    try {
      const contextText = cards.map((c) => `${c.title}: ${c.body}`).join('\n');
      const items = await extractKeyPointsFromSource({
        sourceText: `${query}\n\n${contextText}`,
        sourceLabel: 'Capture Session',
      });
      setCards((prev) => prev.filter((c) => c.id !== sk.id));
      items.forEach((it) => {
        const added = createNote({
          title: it.title,
          body: it.body,
          tint: 'sky',
          inCaptureStream: true,
        });
        updateCard(added.id, { aiGenerated: true, inferenceSource: 'ON_DEVICE' });
      });
    } finally {
      setSpBusy(false);
    }
  };

  const openDraftStudio = async (boardId?: string, existingDraftCard?: CardData) => {
    if (existingDraftCard?.draftMarkdown) {
      setDraftBoardId(existingDraftCard.boardId || '');
      setDraftMarkdown(existingDraftCard.draftMarkdown);
      setDraftCitations(existingDraftCard.draftCitations || []);
      setViewMode('draft');
      return;
    }

    const board = boards.find((b) => b.id === boardId) || boards[0];
    const scopedCards = board
      ? cards.filter(
          (c) =>
            !c.inCaptureStream &&
            (c.boardId === board.id ||
              (c.x >= board.x - 40 &&
                c.x <= board.x + board.width &&
                c.y >= board.y - 40 &&
                c.y <= board.y + board.height))
        )
      : cards.filter((c) => !c.inCaptureStream);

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

  // Double-Click Empty Canvas -> Spatial Synthesis Prompt
  const handleCanvasDoubleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    if (
      target.closest('[data-weave-card="true"]') ||
      target.closest('[data-weave-ui="true"]')
    ) {
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const worldX = (e.clientX - rect.left - pan.x) / zoom;
    const worldY = (e.clientY - rect.top - pan.y) / zoom;
    setCanvasPromptPos({
      screenX: Math.min(window.innerWidth - 360, Math.max(20, e.clientX - 160)),
      screenY: Math.min(window.innerHeight - 170, Math.max(70, e.clientY - 24)),
      worldX,
      worldY,
    });
    setCanvasPromptInput('');
  };

  const runSpatialPromptAction = async (
    mode: 'cluster' | 'contradictions' | 'questions' | 'custom',
    customText?: string
  ) => {
    if (!canvasPromptPos) return;
    const q = (customText ?? canvasPromptInput).trim();

    if (mode === 'custom' && q) {
      const boardMatch = boards.find((b) =>
        b.title.toLowerCase().includes(q.toLowerCase())
      );
      if (boardMatch) {
        animateViewportTo({ x: -boardMatch.x + 140, y: -boardMatch.y + 110 });
        setCanvasPromptPos(null);
        return;
      }
      if (q.toLowerCase().startsWith('find ')) {
        const term = q.slice(5).trim().toLowerCase();
        const cardMatch = cards.find(
          (c) =>
            c.title.toLowerCase().includes(term) ||
            c.body.toLowerCase().includes(term)
        );
        if (cardMatch) {
          animateViewportTo({ x: -cardMatch.x + 260, y: -cardMatch.y + 180 });
          setSelectedIds([cardMatch.id]);
          setCanvasPromptPos(null);
          return;
        }
      }
    }

    const nearby = cards
      .filter((c) => !c.hidden && !c.inCaptureStream)
      .map((c) => ({
        card: c,
        dist: Math.hypot(
          c.x + (c.width || 276) / 2 - canvasPromptPos.worldX,
          c.y + (c.height || 200) / 2 - canvasPromptPos.worldY
        ),
      }))
      .sort((a, b) => a.dist - b.dist)
      .slice(0, 3)
      .map((item) => item.card);

    setCanvasPromptBusy(true);
    try {
      const res = await runSpatialTriangulation({
        mode,
        customPrompt: q || undefined,
        nearbyCards: nearby.map((c) => ({ title: c.title, body: c.body })),
      });
      const created = createNote({
        x: canvasPromptPos.worldX - 138,
        y: canvasPromptPos.worldY - 60,
        title: res.title,
        body: res.body,
        tint:
          mode === 'contradictions'
            ? 'pink'
            : mode === 'questions'
              ? 'lavender'
              : 'sky',
      });
      updateCard(created.id, { aiGenerated: true, inferenceSource: res.source });

      if (nearby.length >= 2) {
        setEdges((prev) => [
          ...prev,
          ...nearby.slice(0, 2).map((nb, idx) => ({
            id: `edge-${Date.now()}-${idx}`,
            fromCardId: nb.id,
            toCardId: created.id,
          })),
        ]);
      }
      setCanvasPromptPos(null);
    } finally {
      setCanvasPromptBusy(false);
    }
  };

  // Dragging cards with board containment & zero-overlap reflow
  const handleCardMouseDown = (e: React.MouseEvent, cardId: string) => {
    e.stopPropagation();
    setSelectedBoardId(null);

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
      const nextX = origX + (ev.clientX - startX) / zoom;
      const nextY = origY + (ev.clientY - startY) / zoom;
      // Detect if card is inside a Spatial Board
      const hostBoard = boards.find(
        (b) =>
          nextX + 120 >= b.x &&
          nextX + 120 <= b.x + b.width &&
          nextY + 80 >= b.y &&
          nextY + 80 <= b.y + b.height
      );
      updateCard(cardId, {
        x: nextX,
        y: nextY,
        boardId: hostBoard?.id,
      });
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      enforceSpatialLayout(cardId);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  // =========================================================================
  // 1. CHROME CAPTURE SIDE PANEL (?mode=sidepanel)
  // =========================================================================
  if (viewMode === 'sidepanel') {
    const selectedSpCard = cards.find((c) => c.id === spSelectedId);
    const hasStagedContent =
      Boolean(spText.trim()) ||
      spStagedSnips.length > 0 ||
      spStagedImages.length > 0;

    return (
      <div className="flex h-screen flex-col bg-[#f9fafb] text-gray-800 font-sans">
        <header className="flex items-center justify-between border-b border-gray-200/80 bg-white px-4 py-3">
          <div className="flex items-center gap-2">
            <WeaveLogo/>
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
            <ArrowUpRight className="w-3.5 h-3.5"/>
          </button>
        </header>

        <div className="bg-white px-3.5 pt-3 pb-3 border-b border-gray-200/70">
          <div className="flex items-center justify-between gap-1 mb-2.5">
            <button
              onClick={() => {
                setSpText('');
                setSpStagedSnips([]);
                setSpStagedImages([]);
              }}
              className="flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium text-gray-700 hover:bg-gray-100 transition"
            >
              <FileText className="w-3.5 h-3.5 text-gray-700"/>
              <span>note</span>
            </button>

            <button
              onClick={toggleWebpagePen}
              className={`flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium transition ${
                spPenListening
                  ? 'bg-gray-900 text-white'
                  : 'text-gray-700 hover:bg-gray-100'
              }`}
              title="Select any text on the open webpage to stage it here"
            >
              <Pencil className="w-3.5 h-3.5"/>
              <span>{spPenListening ? 'pen active' : 'pen'}</span>
            </button>

            <button
              onClick={triggerWebpageSnap}
              className="flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium text-gray-700 hover:bg-gray-100 transition"
              title="Drag-crop any region of the open browser tab"
            >
              <Crop className="w-3.5 h-3.5 text-gray-700"/>
              <span>snap</span>
            </button>

            <button
              onClick={() => uploadInputRef.current?.click()}
              className="flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium text-gray-700 hover:bg-gray-100 transition"
              title="Upload PDF or file to extract key points & figures"
            >
              <Upload className="w-3.5 h-3.5 text-gray-700"/>
              <span>pdf / file</span>
            </button>
          </div>

          <input
            ref={uploadInputRef}
            type="file"
            accept=".pdf,.txt,.md,image/*"
            onChange={(e) => handlePdfOrUpload(e, true)}
            className="hidden"
          />

          <div className="relative min-h-50 flex flex-col justify-between rounded-2xl border border-gray-200 bg-white p-3 focus-within:border-gray-500 transition">
            <div className="space-y-2">
              {spStagedSnips.length > 0 && (
                <div className="space-y-1.5">
                  {spStagedSnips.map((snip) => (
                    <div
                      key={snip.id}
                      className="flex items-start justify-between gap-2 rounded-xl bg-[#faf6ee] border border-[#ebe2d1] px-2.5 py-1.5 text-xs text-gray-800"
                    >
                      <p className="line-clamp-2 leading-snug">{snip.text}</p>
                      <button
                        onClick={() =>
                          setSpStagedSnips((prev) =>
                            prev.filter((s) => s.id !== snip.id)
                          )
                        }
                        className="text-gray-400 hover:text-gray-700 shrink-0"
                      >
                        <X className="w-3 h-3"/>
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {spStagedImages.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {spStagedImages.map((img) => (
                    <div
                      key={img.id}
                      className="relative overflow-hidden rounded-xl border border-gray-200 bg-gray-50"
                    >
                      <img
                        src={img.dataUrl}
                        alt={img.caption}
                        className="h-16 w-24 object-cover"
                      />
                      <button
                        onClick={() =>
                          setSpStagedImages((prev) =>
                            prev.filter((i) => i.id !== img.id)
                          )
                        }
                        className="absolute top-1 right-1 rounded-full bg-gray-900/75 p-0.5 text-white"
                      >
                        <X className="w-2.5 h-2.5"/>
                      </button>
                    </div>
                  ))}
                </div>
              )}

              <textarea
                value={spText}
                onChange={(e) => setSpText(e.target.value)}
                placeholder="/ to write   > for AI actions"
                rows={4}
                className="scrollbar-subtle w-full resize-none bg-transparent text-[13.5px] leading-relaxed text-gray-800 placeholder:text-gray-400 focus:outline-none"
              />
            </div>

            {spStatusLabel && (
              <div className="text-[11px] text-gray-500 pt-1">{spStatusLabel}</div>
            )}
          </div>

          <div className="mt-2.5 flex items-center justify-center gap-2">
            <button
              onClick={() => commitSidePanelComposer(false)}
              disabled={spBusy || !hasStagedContent}
              className="rounded-full border border-gray-300 bg-white px-4 py-1.5 text-xs font-medium text-gray-800 disabled:opacity-40 hover:bg-gray-50 transition"
            >
              Save
            </button>
            <button
              onClick={() => commitSidePanelComposer(true)}
              disabled={spBusy || !hasStagedContent}
              className="rounded-full bg-gray-900 px-4 py-1.5 text-xs font-medium text-white disabled:opacity-40 hover:bg-gray-800 transition"
            >
              {spBusy ? 'Preparing...' : 'Send to Gemini'}
            </button>
          </div>
        </div>

        <div className="scrollbar-subtle flex-1 overflow-y-auto px-3.5 py-3 space-y-2.5">
          {selectedSpCard && (
            <div className="flex items-center justify-between rounded-full bg-gray-900 px-3.5 py-1.5 text-[11px] text-white">
              <span className="truncate max-w-36">
                {selectedSpCard.title || 'Note'}
              </span>
              <div className="flex items-center gap-1.5">
                {PASTEL_SWATCHES.slice(0, 5).map((sw) => (
                  <button
                    key={sw.id}
                    onClick={() => updateCard(selectedSpCard.id, { tint: sw.id })}
                    className={`h-3 w-3 rounded-full border border-white/40 ${sw.dot}`}
                  />
                ))}
                <button
                  onClick={() => {
                    deleteCard(selectedSpCard.id);
                    setSpSelectedId(null);
                  }}
                  className="ml-1 text-gray-300 hover:text-white"
                  title="Delete note"
                >
                  <Trash2 className="w-3.5 h-3.5"/>
                </button>
              </div>
            </div>
          )}

          {cards.map((card) =>
            card.isSkeleton ? (
              <div
                key={card.id}
                className="min-h-50 rounded-2xl border border-gray-200 bg-white p-4 animate-pulse space-y-2.5"
              >
                <div className="h-4 w-1/2 rounded-full bg-gray-200" />
                <div className="h-3 w-full rounded-full bg-gray-100" />
                <div className="h-3 w-4/5 rounded-full bg-gray-100" />
              </div>
            ) : (
              <div
                key={card.id}
                onClick={() => setSpSelectedId(card.id)}
                className={`min-h-50 rounded-2xl border p-4 transition cursor-pointer ${
                  PASTEL_BG[card.tint || 'default']
                } ${
                  spSelectedId === card.id
                    ? 'ring-1 ring-gray-800'
                    : 'hover:border-gray-300'
                }`}
              >
                {card.imageUrl && (
                  <img
                    src={card.imageUrl}
                    alt={card.title}
                    className="mb-2.5 max-h-36 w-full rounded-xl object-contain bg-white border border-gray-100"
                  />
                )}
                <input
                  type="text"
                  value={card.title}
                  onChange={(e) => updateCard(card.id, { title: e.target.value })}
                  placeholder="Untitled"
                  className="w-full bg-transparent text-sm font-semibold text-gray-900 focus:outline-none mb-1.5"
                />
                <textarea
                  value={card.body}
                  onChange={(e) => updateCard(card.id, { body: e.target.value })}
                  rows={4}
                  className="scrollbar-subtle w-full resize-none bg-transparent text-xs leading-relaxed text-gray-700 focus:outline-none"
                />
              </div>
            )
          )}
        </div>

        <form
          onSubmit={handleSidePanelAskGemini}
          className="border-t border-gray-200/80 bg-white p-3"
        >
          <div className="flex items-center gap-2 rounded-full border border-gray-200 bg-gray-50 px-3.5 py-2 focus-within:border-gray-700 focus-within:bg-white transition">
            <Sparkles className="w-3.5 h-3.5 text-gray-700 shrink-0"/>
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
              className="rounded-full bg-gray-900 p-1.5 text-white disabled:opacity-35 hover:bg-gray-800"
            >
              <ArrowUp className="w-3 h-3"/>
            </button>
          </div>
        </form>
      </div>
    );
  }

  // =========================================================================
  // 3. DRAFT STUDIO (Bi-Directional Citation Highlighting)
  // =========================================================================
  if (viewMode === 'draft') {
    const activeBoard = boards.find((b) => b.id === draftBoardId) || boards[0];
    const paragraphs = draftMarkdown.split(/\n\n+/);

    return (
      <div className="flex h-screen bg-[#f9fafb] text-gray-800 font-sans">
        <div className="flex-1 flex flex-col">
          <header className="flex items-center justify-between border-b border-gray-200 bg-white px-6 py-3">
            <div className="flex items-center gap-3">
              <button
                onClick={() => setViewMode('canvas')}
                className="flex items-center gap-1.5 rounded-full border border-gray-200 px-3.5 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50"
              >
                <ArrowLeft className="w-3.5 h-3.5"/>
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
              <Download className="w-3.5 h-3.5"/>
              <span>Export .md</span>
            </button>
          </header>

          <div className="scrollbar-subtle flex-1 overflow-y-auto px-10 py-8">
            <div className="mx-auto max-w-2xl space-y-5">
              {draftBusy ? (
                <div className="space-y-3 animate-pulse">
                  <div className="h-6 w-1/2 rounded-full bg-gray-200" />
                  <div className="h-4 w-full rounded-full bg-gray-100" />
                  <div className="h-4 w-5/6 rounded-full bg-gray-100" />
                </div>
              ) : (
                <>
                  {highlightedSourceId && (
                    <div className="rounded-2xl border border-gray-200 bg-white p-5 space-y-2.5 text-[14.5px] leading-relaxed">
                      <div className="flex items-center justify-between text-[11px] text-gray-400">
                        <span>Citation Trace Highlight</span>
                        <button
                          onClick={() => setHighlightedSourceId(null)}
                          className="text-gray-600 hover:text-gray-900"
                        >
                          Clear
                        </button>
                      </div>
                      {paragraphs.map((para, idx) => {
                        const activeCit = draftCitations.find(
                          (c) => c.cardId === highlightedSourceId
                        );
                        const isMatch =
                          activeCit && para.includes(`[${activeCit.index}]`);
                        return (
                          <p
                            key={idx}
                            className={`rounded-xl px-2.5 py-1.5 transition ${
                              isMatch
                                ? 'bg-[#faf6ee] ring-1 ring-gray-300 text-gray-900'
                                : 'text-gray-600'
                            }`}
                          >
                            {para}
                          </p>
                        );
                      })}
                    </div>
                  )}

                  <textarea
                    value={draftMarkdown}
                    onChange={(e) => setDraftMarkdown(e.target.value)}
                    placeholder="Write or refine your synthesized brief..."
                    className="scrollbar-subtle w-full min-h-130 resize-none bg-transparent text-[15px] leading-relaxed text-gray-800 focus:outline-none"
                  />
                </>
              )}
            </div>
          </div>
        </div>

        <aside className="scrollbar-subtle w-80 border-l border-gray-200 bg-white p-4 overflow-y-auto space-y-2.5">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-gray-400">
            Citations & Source Notes
          </div>
          {(draftCitations.length > 0
            ? draftCitations.map((cit) => ({
                cit,
                card: cards.find((c) => c.id === cit.cardId),
              }))
            : cards.map((card, i) => ({
                cit: { index: i + 1, cardId: card.id, label: card.title },
                card,
              }))
          ).map(({ cit, card }) => {
            if (!card) return null;
            const active = highlightedSourceId === card.id;
            return (
              <div
                key={card.id}
                onClick={() =>
                  setHighlightedSourceId((prev) =>
                    prev === card.id ? null : card.id
                  )
                }
                className={`rounded-2xl border p-3.5 text-xs cursor-pointer transition ${
                  active
                    ? 'border-gray-900 bg-[#faf6ee] shadow-xs'
                    : 'border-gray-200 bg-white hover:border-gray-300'
                }`}
              >
                <div className="flex items-center gap-1.5 font-semibold text-gray-900 mb-1">
                  <span className="rounded-full bg-gray-900 px-1.5 py-0.5 text-[10px] text-white">
                    [{cit.index}]
                  </span>
                  <span className="truncate">{card.title || 'Untitled'}</span>
                </div>
                {card.imageUrl && (
                  <img
                    src={card.imageUrl}
                    alt={card.title}
                    className="my-1.5 max-h-24 w-full rounded-lg object-contain bg-gray-50"
                  />
                )}
                <p className="text-gray-600 line-clamp-3 leading-relaxed">
                  {card.body}
                </p>
              </div>
            );
          })}
        </aside>
      </div>
    );
  }

  // =========================================================================
  // 2. MAIN SPATIAL THINKING CANVAS
  // =========================================================================
  const visibleCards = cards.filter((c) => !c.hidden && !c.inCaptureStream);
  const capturedCards = cards.filter((c) => c.inCaptureStream);

  const sidePanelCards = (
    rightPanel === 'captures' ? capturedCards : cards
  ).filter((c) => {
    if (!panelSearch.trim()) return true;
    const q = panelSearch.toLowerCase();
    return (
      c.title.toLowerCase().includes(q) || c.body.toLowerCase().includes(q)
    );
  });

  return (
    <div className="relative h-screen w-screen overflow-hidden bg-[#f9fafb] text-gray-800 font-sans select-none">
      {/* Clean Top Bar: Weave Logo (Left) + Separate Pills for Resources, Search, Chrome Captures, Library (Right) */}
      {!focusMode && (
        <header
          data-weave-ui="true"
          className="fixed top-3.5 left-4 right-4 z-30 flex items-center justify-between pointer-events-none"
        >
          <div className="pointer-events-auto flex items-center gap-2 rounded-full border border-gray-200/90 bg-white/95 px-3.5 py-1.5 shadow-xs backdrop-blur-xs">
            <WeaveLogo/>
            <span className="text-sm font-semibold tracking-tight text-gray-900">
              Weave
            </span>
          </div>

          <div className="pointer-events-auto flex items-center gap-2 text-xs">
            <button
              onClick={() => setResourcesOpen((v) => !v)}
              className="flex items-center gap-1.5 rounded-full border border-gray-200/90 bg-white/95 px-3.5 py-1.5 text-gray-700 shadow-xs hover:bg-gray-50"
            >
              <FolderOpen className="w-3.5 h-3.5 text-gray-700"/>
              <span>Resources</span>
            </button>

            <button
              onClick={() => setSearchOpen(true)}
              className="flex items-center gap-1.5 rounded-full border border-gray-200/90 bg-white/95 px-3.5 py-1.5 text-gray-700 shadow-xs hover:bg-gray-50"
            >
              <Search className="w-3.5 h-3.5 text-gray-700"/>
              <span>Search</span>
            </button>

            <button
              onClick={() =>
                setRightPanel((p) => (p === 'captures' ? 'none' : 'captures'))
              }
              className={`flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 font-medium shadow-xs transition ${
                rightPanel === 'captures'
                  ? 'border-gray-900 bg-gray-900 text-white'
                  : 'border-gray-200/90 bg-white/95 text-gray-800 hover:bg-gray-50'
              }`}
            >
              <span>Chrome Captures</span>
              {capturedCards.length > 0 && (
                <span className="rounded-full bg-gray-200 px-1.5 py-0.2 text-[10px] text-gray-800">
                  {capturedCards.length}
                </span>
              )}
            </button>

            <button
              onClick={() =>
                setRightPanel((p) => (p === 'library' ? 'none' : 'library'))
              }
              className={`flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 font-medium shadow-xs transition ${
                rightPanel === 'library'
                  ? 'border-gray-900 bg-gray-900 text-white'
                  : 'border-gray-200/90 bg-white/95 text-gray-800 hover:bg-gray-50'
              }`}
            >
              <span>Library</span>
            </button>
          </div>
        </header>
      )}

      {/* Multi-Select Toolbar (Distinct from Single Note & Board Toolbars) */}
      {selectedIds.length > 1 && (
        <div
          data-weave-ui="true"
          className="fixed top-16 left-1/2 -translate-x-1/2 z-30 flex items-center gap-1.5 rounded-full border border-gray-200 bg-gray-900 px-3.5 py-1.5 text-xs text-white shadow-lg"
        >
          <span className="px-1.5 font-medium">{selectedIds.length} notes</span>
          <div className="h-3.5 w-px bg-gray-700" />
          <button
            onClick={groupSelectedIntoBoard}
            className="flex items-center gap-1 rounded-full bg-white/10 px-3 py-1 hover:bg-white/20"
          >
            <Layers className="w-3.5 h-3.5"/>
            <span>Group into Board</span>
          </button>
          <button
            onClick={() => generateFromSelectedNotes('diagram')}
            className="flex items-center gap-1 rounded-full bg-white/10 px-3 py-1 hover:bg-white/20"
          >
            <GitBranch className="w-3.5 h-3.5"/>
            <span>Diagram</span>
          </button>
          <button
            onClick={() => generateFromSelectedNotes('image')}
            className="flex items-center gap-1 rounded-full bg-white/10 px-3 py-1 hover:bg-white/20"
          >
            <ImagePlus className="w-3.5 h-3.5"/>
            <span>Visual</span>
          </button>
          <button
            onClick={connectAllSelected}
            className="flex items-center gap-1 rounded-full bg-white/10 px-3 py-1 hover:bg-white/20"
          >
            <Spline className="w-3.5 h-3.5"/>
            <span>Connect</span>
          </button>
          <button
            onClick={() => {
              selectedIds.forEach((id) => deleteCard(id));
              setSelectedIds([]);
            }}
            className="rounded-full p-1 text-gray-300 hover:bg-white/20 hover:text-white"
            title="Delete selected"
          >
            <Trash2 className="w-3.5 h-3.5"/>
          </button>
        </div>
      )}

      {/* Left Vertical Creation Rail (Icons Only with Hover Tooltips) */}
      {!focusMode && (
        <aside
          data-weave-ui="true"
          className="fixed left-4 top-1/2 -translate-y-1/2 z-30 flex flex-col gap-1.5 rounded-full border border-gray-200/90 bg-white/95 p-1.5 shadow-sm backdrop-blur-xs"
        >
          <button
            onClick={() => createNote({})}
            className="rounded-full p-2 text-gray-700 hover:bg-gray-100"
            title="New Note"
          >
            <FileText className="w-4 h-4"/>
          </button>

          <button
            onClick={() => imageInputRef.current?.click()}
            className="rounded-full p-2 text-gray-700 hover:bg-gray-100"
            title="Add Image"
          >
            <ImageIcon className="w-4 h-4"/>
          </button>

          <button
            onClick={() =>
              setActiveTool((t) => (t === 'draw' ? 'select' : 'draw'))
            }
            className={`rounded-full p-2 transition ${
              activeTool === 'draw'
                ? 'bg-gray-900 text-white'
                : 'text-gray-700 hover:bg-gray-100'
            }`}
            title="Freehand Draw"
          >
            <Pencil className="w-4 h-4"/>
          </button>

          <button
            onClick={() =>
              setActiveTool((t) => (t === 'highlight' ? 'select' : 'highlight'))
            }
            className={`rounded-full p-2 transition ${
              activeTool === 'highlight'
                ? 'bg-gray-900 text-white'
                : 'text-gray-700 hover:bg-gray-100'
            }`}
            title="Highlight Area"
          >
            <Highlighter className="w-4 h-4"/>
          </button>

          <button
            onClick={() => createNote({ tint: 'pink', kind: 'annotate' })}
            className="rounded-full p-2 text-gray-700 hover:bg-gray-100"
            title="Sticky Annotation"
          >
            <StickyNote className="w-4 h-4"/>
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
            className="rounded-full p-2 text-gray-700 hover:bg-gray-100"
            title="Citation Card"
          >
            <Quote className="w-4 h-4"/>
          </button>

          <button
            onClick={() => {
              const created = createNote({
                title: 'Interactive Matrix',
                body: '',
                kind: 'interactive',
              });
              generateInteractiveContainer('Comparison matrix').then((res) =>
                updateCard(created.id, { interactiveData: res.widget })
              );
            }}
            className="rounded-full p-2 text-gray-700 hover:bg-gray-100"
            title="Interactive Container"
          >
            <Table2 className="w-4 h-4"/>
          </button>

          <input
            ref={imageInputRef}
            type="file"
            accept="image/*"
            onChange={(e) => handlePdfOrUpload(e, false)}
            className="hidden"
          />
        </aside>
      )}

      {/* Hybrid Interactive Canvas Surface (Trackpad Pinch/Wheel Zoom + Drag-and-Drop + Collision-Free Layout) */}
      <div
        onWheel={handleCanvasWheel}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          const droppedCardId = e.dataTransfer.getData('text/card-id');
          if (!droppedCardId) return;
          const rect = e.currentTarget.getBoundingClientRect();
          const dropX = (e.clientX - rect.left - pan.x) / zoom - 138;
          const dropY = (e.clientY - rect.top - pan.y) / zoom - 60;
          const hostBoard = boards.find(
            (b) =>
              dropX + 120 >= b.x &&
              dropX + 120 <= b.x + b.width &&
              dropY + 80 >= b.y &&
              dropY + 80 <= b.y + b.height
          );
          setIsSmoothMotion(true);
          const resolved = resolveSpatialLayout(
            cards.map((c) =>
              c.id === droppedCardId
                ? {
                    ...c,
                    inCaptureStream: false,
                    x: dropX,
                    y: dropY,
                    boardId: hostBoard?.id,
                  }
                : c
            ),
            boards,
            droppedCardId
          );
          setCards(resolved.cards);
          setBoards(resolved.boards);
          setTimeout(() => setIsSmoothMotion(false), 260);
        }}
        onMouseDown={(e) => {
          const target = e.target as HTMLElement;
          if (
            target.closest('[data-weave-card="true"]') ||
            target.closest('[data-weave-board="true"]') ||
            target.closest('[data-weave-ui="true"]')
          ) {
            return;
          }

          setSelectedIds([]);
          setSelectedBoardId(null);
          setCanvasPromptPos(null);
          const rect = e.currentTarget.getBoundingClientRect();
          const startWorldX = (e.clientX - rect.left - pan.x) / zoom;
          const startWorldY = (e.clientY - rect.top - pan.y) / zoom;

          if (activeTool === 'draw') {
            const stroke: DrawStroke = {
              id: `stroke-${Date.now()}`,
              points: [{ x: startWorldX, y: startWorldY }],
            };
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
              window.removeEventListener('mousemove', onMove);
              window.removeEventListener('mouseup', onUp);
            };
            window.addEventListener('mousemove', onMove);
            window.addEventListener('mouseup', onUp);
            return;
          }

          if (activeTool === 'highlight') {
            const hzId = `hz-${Date.now()}`;
            setHighlights((prev) => [
              ...prev,
              { id: hzId, x: startWorldX, y: startWorldY, width: 10, height: 10 },
            ]);
            const onMove = (ev: MouseEvent) => {
              const wx = (ev.clientX - rect.left - pan.x) / zoom;
              const wy = (ev.clientY - rect.top - pan.y) / zoom;
              setHighlights((prev) =>
                prev.map((h) =>
                  h.id === hzId
                    ? {
                        ...h,
                        x: Math.min(startWorldX, wx),
                        y: Math.min(startWorldY, wy),
                        width: Math.abs(wx - startWorldX),
                        height: Math.abs(wy - startWorldY),
                      }
                    : h
                )
              );
            };
            const onUp = () => {
              window.removeEventListener('mousemove', onMove);
              window.removeEventListener('mouseup', onUp);
              setActiveTool('select');
            };
            window.addEventListener('mousemove', onMove);
            window.addEventListener('mouseup', onUp);
            return;
          }

          if (activeTool === 'lasso') {
            setLassoBox({ x: startWorldX, y: startWorldY, w: 0, h: 0 });
            const onMove = (ev: MouseEvent) => {
              const wx = (ev.clientX - rect.left - pan.x) / zoom;
              const wy = (ev.clientY - rect.top - pan.y) / zoom;
              const box = {
                x: Math.min(startWorldX, wx),
                y: Math.min(startWorldY, wy),
                w: Math.abs(wx - startWorldX),
                h: Math.abs(wy - startWorldY),
              };
              setLassoBox(box);
              const hitIds = visibleCards
                .filter(
                  (c) =>
                    c.x + (c.width || 276) >= box.x &&
                    c.x <= box.x + box.w &&
                    c.y + (c.height || 200) >= box.y &&
                    c.y <= box.y + box.h
                )
                .map((c) => c.id);
              setSelectedIds(hitIds);
            };
            const onUp = () => {
              setLassoBox(null);
              setActiveTool('select');
              window.removeEventListener('mousemove', onMove);
              window.removeEventListener('mouseup', onUp);
            };
            window.addEventListener('mousemove', onMove);
            window.addEventListener('mouseup', onUp);
            return;
          }

          const startPanX = e.clientX - pan.x;
          const startPanY = e.clientY - pan.y;
          const onMove = (ev: MouseEvent) => {
            setPan({ x: ev.clientX - startPanX, y: ev.clientY - startPanY });
          };
          const onUp = () => {
            window.removeEventListener('mousemove', onMove);
            window.removeEventListener('mouseup', onUp);
          };
          window.addEventListener('mousemove', onMove);
          window.addEventListener('mouseup', onUp);
        }}
        onDoubleClick={handleCanvasDoubleClick}
        className={`relative h-full w-full ${
          activeTool === 'draw' ||
          activeTool === 'highlight' ||
          activeTool === 'lasso' ||
          activeTool === 'connect'
            ? 'cursor-crosshair'
            : activeTool === 'pan'
              ? 'cursor-grab active:cursor-grabbing'
              : 'cursor-default'
        }`}
      >
        <canvas
          ref={htmlCanvasRef}
          className="pointer-events-none absolute inset-0 block"
        />

        <div
          style={{
            transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
            transformOrigin: '0 0',
            transition: isSmoothMotion ? 'transform 280ms cubic-bezier(0.22, 1, 0.36, 1)' : 'none',
          }}
          className="pointer-events-none relative h-full w-full"
        >
          {/* Spatial Boards with Distinct Board Selection & Hover Toolbar */}
          {boards.map((board) => {
            const isBoardActive =
              hoveredBoardId === board.id || selectedBoardId === board.id;
            return (
              <div
                key={board.id}
                data-weave-board="true"
                onMouseEnter={() => setHoveredBoardId(board.id)}
                onMouseLeave={() => {
                  setHoveredBoardId(null);
                  setBoardMoreId(null);
                }}
                onMouseDown={(e) => {
                  e.stopPropagation();
                  setSelectedBoardId(board.id);
                  setSelectedIds([]);
                }}
                style={{
                  left: board.x,
                  top: board.y,
                  width: board.width,
                  height: board.height,
                  transition: isSmoothMotion ? 'all 260ms ease' : 'none',
                }}
                className={`pointer-events-auto absolute rounded-2xl border p-4 ${
                  PASTEL_BG[board.tint || 'default']
                } bg-opacity-55 ${
                  selectedBoardId === board.id
                    ? 'border-gray-800/60 ring-1 ring-gray-800/30'
                    : 'border-gray-200/90'
                }`}
              >
                {isBoardActive && (
                  <div
                    data-weave-ui="true"
                    className="absolute -top-10 left-0 z-30 flex items-center gap-0.5 rounded-full border border-gray-200 bg-white/95 px-2 py-1 shadow-md text-[11px] text-gray-700"
                  >
                    <button
                      onClick={() =>
                        setActiveChatScope({ id: board.id, title: board.title })
                      }
                      className="flex items-center gap-1 rounded-full px-2.5 py-1 font-medium text-gray-800 hover:bg-gray-100"
                    >
                      <Wand2 className="w-3.5 h-3.5 text-gray-700"/>
                      <span>Ask Gemini</span>
                    </button>
                    <button
                      onClick={() => createDraftCardInBoard(board)}
                      className="rounded-full px-2.5 py-1 hover:bg-gray-100 font-medium"
                    >
                      Create Draft
                    </button>
                    <button
                      onClick={() => openDraftStudio(board.id)}
                      className="rounded-full px-2.5 py-1 hover:bg-gray-100"
                    >
                      Open Studio
                    </button>
                    <button
                      onClick={() => setRightPanel('captures')}
                      className="rounded-full px-2.5 py-1 hover:bg-gray-100"
                    >
                      Add Notes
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

                    <div className="relative">
                      <button
                        onClick={() =>
                          setBoardMoreId((v) =>
                            v === board.id ? null : board.id
                          )
                        }
                        className="rounded-full p-1.5 hover:bg-gray-100"
                      >
                        <MoreHorizontal className="w-3.5 h-3.5"/>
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
                            <Tag className="w-3.5 h-3.5"/>
                            <span>Board tags</span>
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
                            <Bookmark className="w-3.5 h-3.5"/>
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
                            <Pin className="w-3.5 h-3.5"/>
                            <span>Pin</span>
                          </button>
                          <button
                            onClick={() => {
                              openDraftStudio(board.id);
                              setBoardMoreId(null);
                            }}
                            className="flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 hover:bg-gray-100"
                          >
                            <Download className="w-3.5 h-3.5"/>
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
                  onMouseDown={(e) => e.stopPropagation()}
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

          {/* Non-Overlapping Cards */}
          {visibleCards.map((card) => {
            const backlinks = edges.filter(
              (ed) => ed.fromCardId === card.id || ed.toCardId === card.id
            ).length;
            return (
              <div
                key={card.id}
                data-weave-card="true"
                style={{
                  left: card.x,
                  top: card.y,
                  transition: isSmoothMotion ? 'left 260ms ease, top 260ms ease' : 'none',
                }}
                className="pointer-events-auto absolute"
              >
                <CanvasCard
                  card={card}
                  isSelected={selectedIds.includes(card.id)}
                  isMultiSelected={selectedIds.length > 1}
                  isConnectSource={connectSourceId === card.id}
                  backlinkCount={backlinks}
                  onSelect={handleCardMouseDown}
                  onDragEnd={() => enforceSpatialLayout(card.id)}
                  onDoubleClickCard={(id) => {
                    const target = cards.find((c) => c.id === id);
                    if (target?.kind === 'draft') {
                      openDraftStudio(target.boardId, target);
                    }
                  }}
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
                  onRunCardAction={handleRunCardAction}
                />
              </div>
            );
          })}
        </div>
      </div>

      {/* Double-Click Empty Canvas Floating Ask Gemini Prompt (No X icon, Upgraded Chips) */}
      {canvasPromptPos && (
        <div
          data-weave-ui="true"
          style={{
            left: canvasPromptPos.screenX,
            top: canvasPromptPos.screenY,
          }}
          className="fixed z-40 w-88 rounded-2xl border border-gray-200 bg-white p-2.5 shadow-xl space-y-2"
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              runSpatialPromptAction('custom');
            }}
            className="flex items-center gap-2 rounded-full bg-gray-50 px-3 py-1.5 border border-gray-200 focus-within:border-gray-700 focus-within:bg-white"
          >
            <Wand2 className="w-3.5 h-3.5 text-gray-700 shrink-0"/>
            <input
              autoFocus
              type="text"
              value={canvasPromptInput}
              onChange={(e) => setCanvasPromptInput(e.target.value)}
              placeholder='Synthesize here, "find ...", or jump to board...'
              className="flex-1 bg-transparent text-xs text-gray-800 placeholder:text-gray-400 focus:outline-none"
            />
            <button
              type="submit"
              disabled={canvasPromptBusy}
              className="rounded-full bg-gray-900 p-1 text-white"
            >
              <ArrowUp className="w-3 h-3"/>
            </button>
          </form>

          <div className="flex flex-wrap items-center gap-1 text-[11px]">
            <button
              onClick={() => runSpatialPromptAction('cluster')}
              disabled={canvasPromptBusy}
              className="rounded-full border border-gray-200 px-2.5 py-0.5 text-gray-700 hover:bg-gray-100"
            >
              Synthesize cluster
            </button>
            <button
              onClick={() => runSpatialPromptAction('contradictions')}
              disabled={canvasPromptBusy}
              className="rounded-full border border-gray-200 px-2.5 py-0.5 text-gray-700 hover:bg-gray-100"
            >
              Surface contradictions
            </button>
            <button
              onClick={() => runSpatialPromptAction('questions')}
              disabled={canvasPromptBusy}
              className="rounded-full border border-gray-200 px-2.5 py-0.5 text-gray-700 hover:bg-gray-100"
            >
              Map next questions
            </button>
          </div>
        </div>
      )}

      {/* Bottom-Left Canvas Stats + Live Zoom Level */}
      {!focusMode && (
        <div
          data-weave-ui="true"
          className="fixed bottom-4 left-4 z-30 rounded-full border border-gray-200/90 bg-white/90 px-3.5 py-1.5 text-[11px] text-gray-500 shadow-xs backdrop-blur-xs"
        >
          {visibleCards.length} notes · {boards.length} boards ·{' '}
          {Math.round(zoom * 100)}%
        </div>
      )}

      {/* Bottom-Center Dock */}
      <div
        data-weave-ui="true"
        className="fixed bottom-4 left-1/2 -translate-x-1/2 z-30 flex items-center gap-1 rounded-full border border-gray-200/90 bg-white/95 px-2.5 py-1.5 shadow-md backdrop-blur-xs text-xs"
      >
        {(
          [
            { id: 'select', label: 'Cursor', icon: MousePointer2 },
            { id: 'pan', label: 'Pan', icon: Hand },
            { id: 'lasso', label: 'Lasso Select', icon: Lasso },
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
              title={t.label}
              className={`rounded-full p-2 transition ${
                active
                  ? 'bg-gray-900 text-white'
                  : 'text-gray-700 hover:bg-gray-100'
              }`}
            >
              <Icon className="w-3.5 h-3.5"/>
            </button>
          );
        })}

        <div className="h-4 w-px bg-gray-200 mx-1" />

        <button
          onClick={() => createBoard()}
          className="flex items-center gap-1.5 rounded-full px-3 py-1.5 text-gray-700 hover:bg-gray-100 transition"
        >
          <SquareDashed className="w-3.5 h-3.5 text-gray-700"/>
          <span>Board</span>
        </button>

        <button
          onClick={() => {
            setConnectSourceId(null);
            setActiveTool((t) => (t === 'connect' ? 'select' : 'connect'));
          }}
          className={`flex items-center gap-1.5 rounded-full px-3 py-1.5 transition ${
            activeTool === 'connect'
              ? 'bg-gray-900 text-white'
              : 'text-gray-700 hover:bg-gray-100'
          }`}
        >
          <Spline className="w-3.5 h-3.5"/>
          <span>Connect</span>
        </button>

        <button
          onClick={alignToGrid}
          className="flex items-center gap-1.5 rounded-full px-3 py-1.5 text-gray-700 hover:bg-gray-100 transition"
        >
          <LayoutGrid className="w-3.5 h-3.5 text-gray-700"/>
          <span>Align</span>
        </button>

        <button
          onClick={() => setFocusMode((f) => !f)}
          className={`flex items-center gap-1.5 rounded-full px-3 py-1.5 transition ${
            focusMode
              ? 'bg-gray-900 text-white'
              : 'text-gray-700 hover:bg-gray-100'
          }`}
        >
          <Maximize2 className="w-3.5 h-3.5"/>
          <span>Focus</span>
        </button>
      </div>

      {/* Bottom-Right Corner: Pure Icons Only */}
      {!focusMode && (
        <aside
          data-weave-ui="true"
          className="fixed bottom-4 right-4 z-30 flex items-center gap-0.5 rounded-full border border-gray-200/90 bg-white/95 px-2 py-1 shadow-sm backdrop-blur-xs text-gray-700"
        >
          <button
            onClick={handleUndo}
            disabled={past.length === 0}
            className="rounded-full p-1.5 hover:bg-gray-100 disabled:opacity-35"
            title="Undo"
          >
            <Undo2 className="w-3.5 h-3.5"/>
          </button>
          <button
            onClick={handleRedo}
            disabled={future.length === 0}
            className="rounded-full p-1.5 hover:bg-gray-100 disabled:opacity-35"
            title="Redo"
          >
            <Redo2 className="w-3.5 h-3.5"/>
          </button>
          <button
            onClick={() =>
              animateViewportTo(pan, Math.max(0.4, +(zoom - 0.15).toFixed(2)))
            }
            className="rounded-full p-1.5 hover:bg-gray-100"
            title="Zoom Out"
          >
            <ZoomOut className="w-3.5 h-3.5"/>
          </button>
          <button
            onClick={() =>
              animateViewportTo(pan, Math.min(2, +(zoom + 0.15).toFixed(2)))
            }
            className="rounded-full p-1.5 hover:bg-gray-100"
            title="Zoom In"
          >
            <ZoomIn className="w-3.5 h-3.5"/>
          </button>
          <button
            onClick={() => setMinimapOpen((m) => !m)}
            className={`rounded-full p-1.5 hover:bg-gray-100 ${
              minimapOpen ? 'bg-gray-200 text-gray-900' : ''
            }`}
            title="Minimap"
          >
            <Compass className="w-3.5 h-3.5"/>
          </button>
          <button
            onClick={() => setRightPanel('library')}
            className="rounded-full p-1.5 hover:bg-gray-100"
            title="History & Library"
          >
            <History className="w-3.5 h-3.5"/>
          </button>
          <button
            onClick={() => setHelpOpen((h) => !h)}
            className="rounded-full p-1.5 hover:bg-gray-100"
            title="Shortcuts & Help"
          >
            <HelpCircle className="w-3.5 h-3.5"/>
          </button>
        </aside>
      )}

      {/* Docked Right Side Panel (Etch-style flush side panel for Chrome Captures OR Library) */}
      {rightPanel !== 'none' && (
        <aside
          data-weave-ui="true"
          className="fixed top-14 right-0 bottom-0 z-30 flex w-80 flex-col border-l border-gray-200 bg-white"
        >
          <div className="border-b border-gray-100 p-3 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-gray-900">
                {rightPanel === 'captures'
                  ? `Chrome Captures (${capturedCards.length})`
                  : `Library (${cards.length})`}
              </span>
              <button
                onClick={() => setRightPanel('none')}
                className="p-1 text-gray-400 hover:text-gray-700"
              >
                <X className="w-4 h-4"/>
              </button>
            </div>

            <div className="flex items-center gap-1.5 rounded-full bg-gray-100 px-3 py-1.5 text-xs">
              <Search className="w-3.5 h-3.5 text-gray-500"/>
              <input
                type="text"
                value={panelSearch}
                onChange={(e) => setPanelSearch(e.target.value)}
                placeholder={
                  rightPanel === 'captures'
                    ? 'Filter captures...'
                    : 'Search all notes...'
                }
                className="w-full bg-transparent focus:outline-none"
              />
            </div>

            {rightPanel === 'captures' && capturedCards.length > 0 && (
              <button
                onClick={() => {
                  setIsSmoothMotion(true);
                  const resolved = resolveSpatialLayout(
                    cards.map((c, idx) =>
                      c.inCaptureStream
                        ? {
                            ...c,
                            inCaptureStream: false,
                            x: 160 + (idx % 3) * 300,
                            y: 140 + Math.floor(idx / 3) * 224,
                          }
                        : c
                    ),
                    boards
                  );
                  setCards(resolved.cards);
                  setBoards(resolved.boards);
                  setTimeout(() => setIsSmoothMotion(false), 300);
                }}
                className="w-full rounded-full border border-gray-200 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50 transition"
              >
                Place all on canvas
              </button>
            )}
          </div>

          <div className="scrollbar-subtle flex-1 overflow-y-auto p-3 space-y-2.5">
            {sidePanelCards.length === 0 ? (
              <p className="py-12 text-center text-xs text-gray-400 px-4">
                {rightPanel === 'captures'
                  ? 'Highlights, snaps, and PDF notes from Chrome appear here. Drag any card onto the canvas.'
                  : 'All workspace notes and boards appear here.'}
              </p>
            ) : (
              sidePanelCards.map((c) => (
                <div
                  key={c.id}
                  draggable
                  onDragStart={(e) => e.dataTransfer.setData('text/card-id', c.id)}
                  onClick={() => {
                    if (!c.inCaptureStream) {
                      animateViewportTo({ x: -c.x + 260, y: -c.y + 180 });
                      setSelectedIds([c.id]);
                    }
                  }}
                  className={`rounded-2xl border p-3.5 text-xs cursor-grab active:cursor-grabbing ${
                    PASTEL_BG[c.tint || 'default']
                  }`}
                >
                  {c.imageUrl && (
                    <img
                      src={c.imageUrl}
                      alt={c.title}
                      className="mb-2 max-h-28 w-full rounded-lg object-contain bg-white"
                    />
                  )}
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

      {/* Resources Drawer */}
      {resourcesOpen && (
        <aside
          data-weave-ui="true"
          className="fixed top-16 right-64 z-40 w-76 rounded-2xl border border-gray-200 bg-white p-3.5 shadow-xl text-xs"
        >
          <div className="mb-2.5 flex items-center justify-between">
            <span className="font-semibold text-gray-800">
              Resources ({resources.length})
            </span>
            <button onClick={() => setResourcesOpen(false)}>
              <X className="w-4 h-4 text-gray-400"/>
            </button>
          </div>
          {resources.length === 0 ? (
            <p className="text-gray-400 text-[11px]">
              Uploaded PDFs, snaps, and images will appear here.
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
          data-weave-ui="true"
          onClick={() => setSearchOpen(false)}
          className="fixed inset-0 z-50 flex items-start justify-center bg-black/20 pt-24 backdrop-blur-xs"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl border border-gray-200 bg-white p-3 shadow-2xl"
          >
            <div className="flex items-center gap-2 border-b border-gray-100 pb-2">
              <Search className="w-4 h-4 text-gray-500"/>
              <input
                autoFocus
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search notes & boards..."
                className="flex-1 text-xs focus:outline-none"
              />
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
                      updateCard(c.id, { inCaptureStream: false, hidden: false });
                      animateViewportTo({ x: -c.x + 260, y: -c.y + 180 });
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

      {/* Scoped Context Chat Drawer */}
      {activeChatScope && (
        <aside
          data-weave-ui="true"
          className="fixed bottom-16 right-4 z-40 flex h-88 w-80 flex-col rounded-2xl border border-gray-200 bg-white shadow-2xl"
        >
          <div className="flex items-center justify-between border-b border-gray-100 px-3.5 py-2.5">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-gray-900">
              <Wand2 className="w-3.5 h-3.5 text-gray-700"/>
              <span className="truncate max-w-52">{activeChatScope.title}</span>
            </div>
            <button onClick={() => setActiveChatScope(null)}>
              <X className="w-4 h-4 text-gray-400"/>
            </button>
          </div>

          <div className="scrollbar-subtle flex-1 overflow-y-auto p-3 space-y-2 text-xs">
            {(chatsByScope[activeChatScope.id] || []).map((m, i) => (
              <div
                key={i}
                className={`rounded-2xl px-3 py-2 leading-relaxed ${
                  m.role === 'user'
                    ? 'bg-gray-900 text-white ml-6'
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
                  contextBlocks: visibleCards.map((c) => ({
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
              placeholder="Ask within this scope..."
              className="flex-1 rounded-full bg-gray-100 px-3 py-1.5 text-xs focus:outline-none"
            />
            <button
              type="submit"
              disabled={chatBusy}
              className="rounded-full bg-gray-900 p-1.5 text-white"
            >
              <ArrowUp className="w-3 h-3"/>
            </button>
          </form>
        </aside>
      )}

      {/* Minimap Preview */}
      {minimapOpen && (
        <div
          data-weave-ui="true"
          className="fixed bottom-16 right-4 z-30 h-32 w-44 rounded-2xl border border-gray-200 bg-white/95 p-2 shadow-md"
        >
          <div className="relative h-full w-full bg-gray-50 rounded-xl overflow-hidden">
            {visibleCards.map((c) => (
              <div
                key={c.id}
                style={{
                  left: `${Math.min(85, Math.max(4, c.x / 18))}%`,
                  top: `${Math.min(85, Math.max(4, c.y / 14))}%`,
                }}
                className="absolute h-2.5 w-3.5 rounded-xs bg-gray-700/60"
              />
            ))}
          </div>
        </div>
      )}

      {/* Keyboard & Shortcut Help Popover */}
      {helpOpen && (
        <div
          data-weave-ui="true"
          className="fixed bottom-16 right-4 z-40 w-64 rounded-2xl border border-gray-200 bg-white p-3.5 shadow-xl text-xs space-y-1.5 text-gray-700"
        >
          <div className="flex items-center justify-between font-semibold text-gray-900">
            <span>Shortcuts</span>
            <button onClick={() => setHelpOpen(false)}>
              <X className="w-3.5 h-3.5 text-gray-400"/>
            </button>
          </div>
          <div>• Pinch / Ctrl+Scroll: Zoom canvas</div>
          <div>• Double-click canvas: Synthesize / Jump</div>
          <div>• Type / in note: Format, Media & LaTeX</div>
          <div>• Type &gt; in note: Classified AI</div>
        </div>
      )}
    </div>
  );
}

export default App;
