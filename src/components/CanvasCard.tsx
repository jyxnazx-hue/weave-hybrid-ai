import React, { useState, useRef, useEffect } from 'react';
import {
  Sparkles,
  Copy,
  Pin,
  Spline,
  Maximize2,
  Minimize2,
  Trash2,
  MoreHorizontal,
  Link2,
  Bookmark,
  Lock,
  Unlock,
  Tag,
  Quote,
  Download,
  ArrowLeftRight,
  EyeOff,
  Volume2,
  ExternalLink,
  Check,
} from 'lucide-react';
import type { CardData, PastelTint } from '../types';

interface CanvasCardProps {
  card: CardData;
  isSelected: boolean;
  isMultiSelected: boolean;
  isConnectSource: boolean;
  backlinkCount: number;
  onSelect: (e: React.MouseEvent, cardId: string) => void;
  onUpdate: (cardId: string, patch: Partial<CardData>) => void;
  onDelete: (cardId: string) => void;
  onDuplicate: (cardId: string) => void;
  onStartConnect: (cardId: string) => void;
  onOpenCardAI: (cardId: string) => void;
  onRunXRay: (cardId: string) => Promise<void>;
  onRunMicroFlow: (cardId: string) => Promise<void>;
  onRunInlineCommand: (
    cardId: string,
    cmd: 'simplify' | 'distill' | 'continue' | 'counter' | 'questions' | 'latex'
  ) => Promise<void>;
}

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

const SLASH_ITEMS = [
  { cmd: '/h1', label: 'Heading 1', insert: '\n# ' },
  { cmd: '/h2', label: 'Heading 2', insert: '\n## ' },
  { cmd: '/list', label: 'Bullet List', insert: '\n• ' },
  { cmd: '/todo', label: 'Checklist', insert: '\n☐ ' },
  { cmd: '/quote', label: 'Blockquote', insert: '\n> ' },
  { cmd: '/latex', label: 'LaTeX Equation', insert: '\n$$\n\\int_{a}^{b} f(x)\\,dx\n$$\n' },
  { cmd: '/code', label: 'Code Block', insert: '\n```\n\n```\n' },
  { cmd: '/div', label: 'Divider', insert: '\n---\n' },
];

const AI_TRIGGER_ITEMS = [
  { cmd: 'simplify', label: 'Simplify into 3 points' },
  { cmd: 'distill', label: 'Distill core claim' },
  { cmd: 'continue', label: 'Continue writing' },
  { cmd: 'counter', label: 'Generate counter-argument' },
  { cmd: 'questions', label: 'Surface open questions' },
  { cmd: 'latex', label: 'Format as LaTeX math' },
] as const;

export const CanvasCard: React.FC<CanvasCardProps> = ({
  card,
  isSelected,
  isMultiSelected,
  isConnectSource,
  backlinkCount,
  onSelect,
  onUpdate,
  onDelete,
  onDuplicate,
  onStartConnect,
  onOpenCardAI,
  onRunXRay,
  onRunMicroFlow,
  onRunInlineCommand,
}) => {
  const [hovered, setHovered] = useState(false);
  const [showColors, setShowColors] = useState(false);
  const [showMore, setShowMore] = useState(false);
  const [isFullScreen, setIsFullScreen] = useState(false);
  const [copiedToast, setCopiedToast] = useState(false);
  const [slashMenu, setSlashMenu] = useState<'/' | '>' | null>(null);
  const [busyCmd, setBusyCmd] = useState<string | null>(null);
  const bodyRef = useRef(null as HTMLTextAreaElement | null);

  useEffect(() => {
    if (bodyRef.current && !isFullScreen) {
      bodyRef.current.style.height = 'auto';
      bodyRef.current.style.height = `${Math.max(108, bodyRef.current.scrollHeight)}px`;
    }
  }, [card.body, isFullScreen]);

  const handleBodyChange = (val: string) => {
    if (card.locked) return;
    onUpdate(card.id, { body: val, updatedAt: Date.now() });
    const lastChar = val.slice(-1);
    const prevChar = val.slice(-2, -1);
    if (lastChar === '/' && (prevChar === '' || prevChar === '\n' || prevChar === ' ')) {
      setSlashMenu('/');
    } else if (
      lastChar === '>' &&
      (prevChar === '' || prevChar === '\n' || prevChar === ' ')
    ) {
      setSlashMenu('>');
    } else if (slashMenu) {
      setSlashMenu(null);
    }
  };

  const applySlashBlock = (insert: string) => {
    const cleaned = card.body.replace(/\/$/, '');
    onUpdate(card.id, { body: `${cleaned}${insert}`, updatedAt: Date.now() });
    setSlashMenu(null);
    bodyRef.current?.focus();
  };

  const triggerAICommand = async (
    cmd: 'simplify' | 'distill' | 'continue' | 'counter' | 'questions' | 'latex'
  ) => {
    const cleaned = card.body.replace(/>$/, '').trim();
    onUpdate(card.id, { body: cleaned });
    setSlashMenu(null);
    setBusyCmd(cmd);
    try {
      await onRunInlineCommand(card.id, cmd);
    } finally {
      setBusyCmd(null);
    }
  };

  const startResize = (e: React.MouseEvent) => {
    if (card.locked) return;
    e.stopPropagation();
    e.preventDefault();
    const startX = e.clientX;
    const startY = e.clientY;
    const startW = card.width || 272;
    const startH = card.height || 200;

    const onMove = (moveEvent: MouseEvent) => {
      const nextW = Math.max(220, startW + (moveEvent.clientX - startX));
      const nextH = Math.max(200, startH + (moveEvent.clientY - startY));
      onUpdate(card.id, { width: nextW, height: nextH });
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const showFloatingBar = (hovered || isSelected) && !isMultiSelected;

  if (card.isSkeleton) {
    return (
      <div
        style={{ width: card.width || 272, minHeight: 200 }}
        className="rounded-2xl border border-gray-200 bg-white p-4 shadow-xs animate-pulse"
      >
        <div className="h-4 w-2/3 rounded-full bg-gray-200 mb-3" />
        <div className="space-y-2">
          <div className="h-3 w-full rounded-full bg-gray-100" />
          <div className="h-3 w-5/6 rounded-full bg-gray-100" />
          <div className="h-3 w-4/6 rounded-full bg-gray-100" />
        </div>
      </div>
    );
  }

  const cardInner = (
    <div
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => {
        setHovered(false);
        setShowColors(false);
        setShowMore(false);
      }}
      onMouseDown={(e) => {
        if (!isFullScreen) onSelect(e, card.id);
      }}
      style={
        isFullScreen
          ? undefined
          : {
              width: card.width || 272,
              minHeight: Math.max(200, card.height || 200),
            }
      }
      className={`group relative rounded-2xl border transition-all duration-150 select-none ${
        PASTEL_BG[card.tint || 'default']
      } ${
        isFullScreen
          ? 'w-full max-w-2xl `min-h-[480px]` p-8 shadow-2xl'
          : 'p-4'
      } ${
        isConnectSource
          ? 'ring-2 ring-sky-700 shadow-md'
          : isSelected
            ? 'ring-1 ring-sky-700/40 shadow-md'
            : 'shadow-[0_1px_3px_rgba(0,0,0,0.03)] hover:shadow-md'
      }`}
    >
      {/* Hover / Selection Floating Pill Bar: 7 Primary Actions + "..." More */}
      {showFloatingBar && (
        <div
          onMouseDown={(e) => e.stopPropagation()}
          className="absolute -top-10 left-0 z-30 flex items-center gap-0.5 rounded-full border border-gray-200/90 bg-white/95 px-2 py-1 shadow-md backdrop-blur-xs text-gray-700"
        >
          {/* 1. Ask Gemini (Single Sparkle Icon + Ask Gemini) */}
          <button
            onClick={() => onOpenCardAI(card.id)}
            className="flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium text-sky-800 hover:bg-sky-50 transition"
            title="Ask Gemini about this note"
          >
            <Sparkles className="w-3.5 h-3.5 text-sky-700" />
            <span>Ask Gemini</span>
          </button>

          {/* 2. Pastel Color Pill */}
          <div className="relative">
            <button
              onClick={() => {
                setShowColors((v) => !v);
                setShowMore(false);
              }}
              className="flex items-center justify-center rounded-full p-1.5 hover:bg-gray-100"
              title="Note pastel color"
            >
              <span className="h-3.5 w-3.5 rounded-full border border-gray-400 bg-linear-to-tr from-[#f5ebd6] via-[#fadce8] to-[#d9ecf8]" />
            </button>
            {showColors && (
              <div className="absolute left-0 top-8 z-40 flex items-center gap-1.5 rounded-full border border-gray-200 bg-white px-2.5 py-1.5 shadow-lg">
                {PASTEL_SWATCHES.map((sw) => (
                  <button
                    key={sw.id}
                    onClick={() => {
                      onUpdate(card.id, { tint: sw.id });
                      setShowColors(false);
                    }}
                    title={sw.label}
                    className={`h-4 w-4 rounded-full border border-gray-300 transition hover:scale-110 ${sw.dot} ${
                      card.tint === sw.id ? 'ring-2 ring-sky-700' : ''
                    }`}
                  />
                ))}
              </div>
            )}
          </div>

          {/* 3. Duplicate */}
          <button
            onClick={() => onDuplicate(card.id)}
            className="rounded-full p-1.5 hover:bg-gray-100 text-gray-700"
            title="Duplicate"
          >
            <Copy className="w-3.5 h-3.5" />
          </button>

          {/* 4. Pin */}
          <button
            onClick={() => onUpdate(card.id, { pinned: !card.pinned })}
            className={`rounded-full p-1.5 hover:bg-gray-100 ${
              card.pinned ? 'text-sky-700 bg-sky-50' : 'text-gray-700'
            }`}
            title={card.pinned ? 'Unpin' : 'Pin'}
          >
            <Pin className="w-3.5 h-3.5" />
          </button>

          {/* 5. Connect */}
          <button
            onClick={() => onStartConnect(card.id)}
            className="rounded-full p-1.5 hover:bg-gray-100 text-gray-700"
            title="Connect to another note"
          >
            <Spline className="w-3.5 h-3.5" />
          </button>

          {/* 6. Full Screen */}
          <button
            onClick={() => setIsFullScreen((v) => !v)}
            className="rounded-full p-1.5 hover:bg-gray-100 text-gray-700"
            title={isFullScreen ? 'Exit full screen' : 'Full screen'}
          >
            {isFullScreen ? (
              <Minimize2 className="w-3.5 h-3.5" />
            ) : (
              <Maximize2 className="w-3.5 h-3.5" />
            )}
          </button>

          {/* 7. Delete */}
          <button
            onClick={() => onDelete(card.id)}
            className="rounded-full p-1.5 hover:bg-gray-100 text-gray-700"
            title="Delete"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>

          {/* "..." More Overflow Menu */}
          <div className="relative">
            <button
              onClick={() => {
                setShowMore((v) => !v);
                setShowColors(false);
              }}
              className="rounded-full p-1.5 hover:bg-gray-100 text-gray-700"
              title="More options"
            >
              <MoreHorizontal className="w-3.5 h-3.5" />
            </button>

            {showMore && (
              <div className="absolute right-0 top-8 z-40 w-44 rounded-2xl border border-gray-200 bg-white p-1.5 shadow-xl text-xs text-gray-700">
                <button
                  onClick={() => {
                    navigator.clipboard?.writeText(`${card.title}\n${card.body}`);
                    setCopiedToast(true);
                    setTimeout(() => setCopiedToast(false), 1200);
                    setShowMore(false);
                  }}
                  className="flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 hover:bg-gray-100"
                >
                  {copiedToast ? (
                    <Check className="w-3.5 h-3.5 text-sky-700" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  <span>{copiedToast ? 'Copied' : 'Copy text'}</span>
                </button>

                <button
                  onClick={() => {
                    const url = window.prompt('Attach reference URL:', card.sourceUrl || 'https://');
                    if (url !== null) onUpdate(card.id, { sourceUrl: url, sourceLabel: url.replace(/^https?:\/\//, '').slice(0, 32) });
                    setShowMore(false);
                  }}
                  className="flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 hover:bg-gray-100"
                >
                  <Link2 className="w-3.5 h-3.5" />
                  <span>Link URL</span>
                </button>

                <button
                  onClick={() => {
                    onUpdate(card.id, { saved: !card.saved });
                    setShowMore(false);
                  }}
                  className="flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 hover:bg-gray-100"
                >
                  <Bookmark className="w-3.5 h-3.5" />
                  <span>{card.saved ? 'Saved ✓' : 'Save note'}</span>
                </button>

                <button
                  onClick={() => {
                    onUpdate(card.id, { locked: !card.locked });
                    setShowMore(false);
                  }}
                  className="flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 hover:bg-gray-100"
                >
                  {card.locked ? (
                    <Unlock className="w-3.5 h-3.5" />
                  ) : (
                    <Lock className="w-3.5 h-3.5" />
                  )}
                  <span>{card.locked ? 'Unlock' : 'Lock'}</span>
                </button>

                <button
                  onClick={() => {
                    const tag = window.prompt('Add tag (e.g. philosophy, math):');
                    if (tag?.trim()) {
                      onUpdate(card.id, {
                        tags: [...new Set([...(card.tags || []), tag.trim()])],
                      });
                    }
                    setShowMore(false);
                  }}
                  className="flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 hover:bg-gray-100"
                >
                  <Tag className="w-3.5 h-3.5" />
                  <span>Tag</span>
                </button>

                <button
                  onClick={() => {
                    const cite = window.prompt('Citation anchor (e.g. Aristotle, Physics II.3):', card.sourceLabel || '');
                    if (cite !== null) onUpdate(card.id, { sourceLabel: cite, kind: 'citation' });
                    setShowMore(false);
                  }}
                  className="flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 hover:bg-gray-100"
                >
                  <Quote className="w-3.5 h-3.5" />
                  <span>Cite</span>
                </button>

                <button
                  onClick={() => {
                    const blob = new Blob([`# ${card.title}\n\n${card.body}`], {
                      type: 'text/markdown',
                    });
                    const a = document.createElement('a');
                    a.href = URL.createObjectURL(blob);
                    a.download = `${(card.title || 'note').toLowerCase().replace(/\s+/g, '-')}.md`;
                    a.click();
                    setShowMore(false);
                  }}
                  className="flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 hover:bg-gray-100"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Export .md</span>
                </button>

                <div className="flex w-full items-center justify-between rounded-xl px-2.5 py-1.5 text-gray-500">
                  <span className="flex items-center gap-2">
                    <ArrowLeftRight className="w-3.5 h-3.5" />
                    <span>Backlinks</span>
                  </span>
                  <span className="text-[11px] font-medium">{backlinkCount}</span>
                </div>

                <button
                  onClick={() => {
                    onUpdate(card.id, { hidden: true });
                    setShowMore(false);
                  }}
                  className="flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 hover:bg-gray-100"
                >
                  <EyeOff className="w-3.5 h-3.5" />
                  <span>Hide</span>
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Title */}
      <input
        type="text"
        value={card.title}
        readOnly={card.locked}
        onMouseDown={(e) => e.stopPropagation()}
        onChange={(e) =>
          onUpdate(card.id, { title: e.target.value, updatedAt: Date.now() })
        }
        placeholder="Untitled"
        className="w-full bg-transparent text-[15px] font-semibold leading-snug text-gray-900 placeholder:text-gray-400 focus:outline-none mb-1.5"
      />

      {/* Optional Visual Attachment */}
      {card.imageUrl && (
        <div className="mb-2.5 overflow-hidden rounded-xl border border-gray-200/70">
          <img
            src={card.imageUrl}
            alt={card.title}
            className="w-full max-h-48 object-cover"
          />
        </div>
      )}

      {/* Body with subtle scrollbar */}
      <textarea
        ref={bodyRef}
        value={card.body}
        readOnly={card.locked}
        onMouseDown={(e) => e.stopPropagation()}
        onChange={(e) => handleBodyChange(e.target.value)}
        placeholder="/ to write   > for AI actions"
        rows={4}
        className="scrollbar-subtle w-full resize-none bg-transparent text-[13.5px] leading-relaxed text-gray-700 placeholder:text-gray-400 focus:outline-none"
      />

      {/* "/" Markdown & LaTeX Menu OR ">" Inline AI Menu */}
      {slashMenu && (
        <div
          onMouseDown={(e) => e.stopPropagation()}
          className="mt-1.5 rounded-2xl border border-gray-200 bg-white p-1.5 shadow-lg text-xs z-40"
        >
          <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-gray-400">
            {slashMenu === '>' ? 'Ask Gemini Inline' : 'Formatting & LaTeX'}
          </div>
          {slashMenu === '/'
            ? SLASH_ITEMS.map((item) => (
                <button
                  key={item.cmd}
                  onClick={() => applySlashBlock(item.insert)}
                  className="flex w-full items-center justify-between rounded-xl px-2.5 py-1.5 text-left hover:bg-gray-100 text-gray-700"
                >
                  <span>{item.label}</span>
                  <span className="font-mono text-[10px] text-gray-400">
                    {item.cmd}
                  </span>
                </button>
              ))
            : AI_TRIGGER_ITEMS.map((item) => (
                <button
                  key={item.cmd}
                  onClick={() => triggerAICommand(item.cmd)}
                  className="flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-left hover:bg-sky-50 text-gray-700"
                >
                  <Sparkles className="w-3 h-3 text-sky-700 shrink-0" />
                  <span>{busyCmd === item.cmd ? 'Running...' : item.label}</span>
                </button>
              ))}
        </div>
      )}

      {/* Optional X-Ray Points */}
      {card.xrayPoints && card.xrayPoints.length > 0 && (
        <div className="mt-2.5 rounded-xl `bg-black/5` p-2.5 text-xs text-gray-700">
          <ul className="list-disc pl-4 space-y-1">
            {card.xrayPoints.map((pt, i) => (
              <li key={i}>{pt}</li>
            ))}
          </ul>
        </div>
      )}

      {/* Optional 3-Box Micro-Flow */}
      {card.microFlow && card.microFlow.length > 0 && (
        <div className="mt-2.5 grid grid-cols-3 gap-1.5 text-[11px]">
          {card.microFlow.map((node, idx) => (
            <div
              key={node.id || idx}
              className="rounded-xl border border-gray-200/80 bg-white/70 p-2"
            >
              <div className="font-medium text-gray-800 truncate">
                {node.label}
              </div>
              {node.detail && (
                <div className="text-gray-500 line-clamp-2 mt-0.5">
                  {node.detail}
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Attached Voice Notes */}
      {card.voiceNotes && card.voiceNotes.length > 0 && (
        <div className="mt-2.5 space-y-1.5">
          {card.voiceNotes.map((vn) => (
            <div
              key={vn.id}
              onMouseDown={(e) => e.stopPropagation()}
              className="flex items-center justify-between rounded-full border border-gray-200/80 bg-white/80 px-3 py-1 text-[11px] text-gray-700"
            >
              <span className="flex items-center gap-1.5 truncate">
                <Volume2 className="w-3 h-3 text-gray-600 shrink-0" />
                <span className="truncate">{vn.transcript}</span>
              </span>
              {vn.audioUrl && (
                <audio controls src={vn.audioUrl} className="h-5 w-24 shrink-0" />
              )}
            </div>
          ))}
        </div>
      )}

      {/* Tags & Source Anchor Footer */}
      {((card.tags && card.tags.length > 0) || card.sourceLabel) && (
        <div className="mt-2.5 pt-2 border-t`border-black/[0.05] flex flex-wrap items-center justify-between gap-1 text-[11px] text-gray-400">
          <div className="flex flex-wrap gap-1">
            {card.tags?.map((t) => (
              <span
                key={t}
                className="rounded-full`bg-black/[0.04] px-2 py-0.5 text-[10px] text-gray-600"
              >
                #{t}
              </span>
            ))}
          </div>
          {card.sourceUrl ? (
            <a
              href={card.sourceUrl}
              target="_blank"
              rel="noreferrer"
              onMouseDown={(e) => e.stopPropagation()}
              className="flex items-center gap-1 hover:text-sky-700 truncate max-w-44"
            >
              <ExternalLink className="w-3 h-3 shrink-0" />
              <span className="truncate">{card.sourceLabel || card.sourceUrl}</span>
            </a>
          ) : (
            <span className="truncate max-w-44">{card.sourceLabel || ''}</span>
          )}
        </div>
      )}

      {/* Quick Inline AI Strip when Triggered from Ask Gemini */}
      {!isFullScreen && isSelected && !isMultiSelected && (
        <div
          onMouseDown={(e) => e.stopPropagation()}
          className="mt-2 flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity"
        >
          <button
            onClick={() => onRunXRay(card.id)}
            className="rounded-full border border-gray-200 bg-white/80 px-2 py-0.5 text-[10px] text-gray-600 hover:border-sky-700 hover:text-sky-800"
          >
            3-pt X-Ray
          </button>
          <button
            onClick={() => onRunMicroFlow(card.id)}
            className="rounded-full border border-gray-200 bg-white/80 px-2 py-0.5 text-[10px] text-gray-600 hover:border-sky-700 hover:text-sky-800"
          >
            Micro-Flow
          </button>
        </div>
      )}

      {/* Subtle Bottom-Right Resize Handle */}
      {!isFullScreen && !card.locked && (
        <div
          onMouseDown={startResize}
          title="Drag to resize"
          className="absolute bottom-2 right-2 h-3 w-3 cursor-nwse-resize opacity-0 group-hover:opacity-50 transition-opacity"
        >
          <svg viewBox="0 0 12 12" className="w-full h-full text-gray-500">
            <path
              d="M10 2L2 10M10 6L6 10"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
            />
          </svg>
        </div>
      )}
    </div>
  );

  if (isFullScreen) {
    return (
      <div
        onClick={() => setIsFullScreen(false)}
        className="fixed inset-0 z-50 flex items-center justify-center bg-black/25 p-6 backdrop-blur-xs"
      >
        <div onClick={(e) => e.stopPropagation()} className="w-full max-w-2xl">
          {cardInner}
        </div>
      </div>
    );
  }

  return cardInner;
};
