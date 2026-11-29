import React, { useState, useRef, useEffect } from 'react';
import katex from 'katex';
import {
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
  ExternalLink,
  Check,
  Wand2,
  ArrowRight,
  FileText,
  Highlighter,
  ImagePlus,
  Upload,
} from 'lucide-react';
import type {
  CardData,
  PastelTint,
  TextHighlightColor,
  TextHighlightSpan,
} from '../types';

export const PASTEL_BG: Record<PastelTint, string> = {
  default: 'bg-white border-gray-200/90',
  cream: 'bg-[#faf6ee] border-[#ebe2d1]',
  pink: 'bg-[#fdf2f6] border-[#f4dce6]',
  sky: 'bg-[#f1f7fb] border-[#d9e8f3]',
  sage: 'bg-[#f2f7f3] border-[#dce8df]',
  lavender: 'bg-[#f5f3fb] border-[#e4dff3]',
};

export const PASTEL_SWATCHES: { id: PastelTint; label: string; dot: string }[] = [
  { id: 'default', label: 'Paper White', dot: 'bg-white' },
  { id: 'cream', label: 'Warm Cream', dot: 'bg-[#f5ebd6]' },
  { id: 'pink', label: 'Soft Blush', dot: 'bg-[#fadce8]' },
  { id: 'sky', label: 'Pale Sky', dot: 'bg-[#d9ecf8]' },
  { id: 'sage', label: 'Sage Mist', dot: 'bg-[#dcecdf]' },
  { id: 'lavender', label: 'Soft Lavender', dot: 'bg-[#e6e0f8]' },
];

const TEXT_HIGHLIGHT_CLASSES: Record<TextHighlightColor, string> = {
  amber: 'bg-amber-200/75 text-gray-900 rounded px-1',
  rose: 'bg-rose-200/75 text-gray-900 rounded px-1',
  sky: 'bg-sky-200/75 text-gray-900 rounded px-1',
  mint: 'bg-emerald-200/75 text-gray-900 rounded px-1',
  violet: 'bg-purple-200/75 text-gray-900 rounded px-1',
};

const TEXT_HIGHLIGHT_SWATCHES: { id: TextHighlightColor; dot: string }[] = [
  { id: 'amber', dot: 'bg-amber-300' },
  { id: 'rose', dot: 'bg-rose-300' },
  { id: 'sky', dot: 'bg-sky-300' },
  { id: 'mint', dot: 'bg-emerald-300' },
  { id: 'violet', dot: 'bg-purple-300' },
];

const SLASH_ITEMS = [
  { cmd: '/h1', label: 'Heading 1', action: 'block', insert: '\n# ' },
  { cmd: '/h2', label: 'Heading 2', action: 'block', insert: '\n## ' },
  { cmd: '/list', label: 'Bullet List', action: 'block', insert: '\n- ' },
  { cmd: '/todo', label: 'Checklist', action: 'block', insert: '\n[ ] ' },
  { cmd: '/quote', label: 'Blockquote', action: 'block', insert: '\n> ' },
  {
    cmd: '/latex',
    label: 'LaTeX Equation',
    action: 'block',
    insert: '\n$$\n\\int_{a}^{b} f(x)\\,dx\n$$\n',
  },
  { cmd: '/media', label: 'Media / Image', action: 'media', insert: '' },
  { cmd: '/link', label: 'Link Embed', action: 'link', insert: '' },
  { cmd: '/div', label: 'Divider', action: 'block', insert: '\n---\n' },
] as const;

const AI_CLASSIFIED_GROUPS = [
  {
    group: 'Writing & Reasoning',
    items: [
      { cmd: 'summarize', label: 'Summarize into 3 points' },
      { cmd: 'continue', label: 'Continue writing' },
      { cmd: 'counter', label: 'Counter-argument' },
      { cmd: 'questions', label: 'Open questions' },
      { cmd: 'latex', label: 'Format as LaTeX math' },
    ],
  },
  {
    group: 'Visual & Interactive',
    items: [
      { cmd: 'diagram', label: 'Generate Diagram' },
      { cmd: 'image', label: 'Generate Image' },
      { cmd: 'interactive', label: 'Interactive Container' },
    ],
  },
] as const;

// Apply inline text highlights & links onto a text string
function renderInlineFragments(
  text: string,
  highlights: TextHighlightSpan[] = []
): React.ReactNode {
  if (!text) return null;

  // Match URLs first or highlighted phrases
  const parts: React.ReactNode[] = [];
  let remaining = text;
  let keyIdx = 0;

  while (remaining.length > 0) {
    let earliestIdx = -1;
    let matchedSpan: TextHighlightSpan | null = null;

    for (const h of highlights) {
      if (!h.phrase) continue;
      const idx = remaining.indexOf(h.phrase);
      if (idx !== -1 && (earliestIdx === -1 || idx < earliestIdx)) {
        earliestIdx = idx;
        matchedSpan = h;
      }
    }

    if (earliestIdx === -1 || !matchedSpan) {
      parts.push(<span key={keyIdx++}>{remaining}</span>);
      break;
    }

    if (earliestIdx > 0) {
      parts.push(<span key={keyIdx++}>{remaining.slice(0, earliestIdx)}</span>);
    }
    parts.push(
      <mark
        key={keyIdx++}
        className={TEXT_HIGHLIGHT_CLASSES[matchedSpan.color]}
      >
        {matchedSpan.phrase}
      </mark>
    );
    remaining = remaining.slice(earliestIdx + matchedSpan.phrase.length);
  }

  return parts;
}

// Rich Markdown + KaTeX + Highlight Renderer for Non-Editing View
const FormattedCardBody: React.FC<{
  body: string;
  highlights?: TextHighlightSpan[];
  onToggleCheckbox: (lineIndex: number) => void;
}> = ({ body, highlights, onToggleCheckbox }) => {
  if (!body.trim()) {
    return (
      <div className="text-[13px] text-gray-400">
        Click to write · / to format · &gt; for AI
      </div>
    );
  }

  // Handle display LaTeX blocks $$ ... $$
  const blocks = body.split(/(\$\$[\s\S]*?\$\$)/g);

  return (
    <div className="space-y-1.5 text-[13.5px] leading-relaxed text-gray-700 select-text">
      {blocks.map((block, bIdx) => {
        if (block.startsWith('$$') && block.endsWith('$$')) {
          const expr = block.slice(2, -2).trim();
          try {
            const html = katex.renderToString(expr, {
              throwOnError: false,
              displayMode: true,
            });
            return (
              <div
                key={bIdx}
                className="my-1.5 overflow-x-auto rounded-xl bg-black/3 px-2.5 py-2 text-gray-900"
                dangerouslySetInnerHTML={{ __html: html }}
              />
            );
          } catch {
            return (
              <pre key={bIdx} className="font-mono text-xs text-gray-700">
                {expr}
              </pre>
            );
          }
        }

        const lines = block.split('\n');
        return lines.map((line, lIdx) => {
          const trimmed = line.trim();
          if (!trimmed) return <div key={`${bIdx}-${lIdx}`} className="h-1" />;

          if (trimmed === '---') {
            return (
              <hr
                key={`${bIdx}-${lIdx}`}
                className="my-2 border-gray-200/80"
              />
            );
          }
          if (trimmed.startsWith('# ')) {
            return (
              <h3
                key={`${bIdx}-${lIdx}`}
                className="text-[15px] font-bold text-gray-900 pt-0.5"
              >
                {renderInlineFragments(trimmed.slice(2), highlights)}
              </h3>
            );
          }
          if (trimmed.startsWith('## ')) {
            return (
              <h4
                key={`${bIdx}-${lIdx}`}
                className="text-[14px] font-semibold text-gray-900 pt-0.5"
              >
                {renderInlineFragments(trimmed.slice(3), highlights)}
              </h4>
            );
          }
          if (trimmed.startsWith('- ') || trimmed.startsWith('• ')) {
            return (
              <div
                key={`${bIdx}-${lIdx}`}
                className="flex items-start gap-2 pl-1"
              >
                <span className="mt-2 h-1 w-1 rounded-full bg-gray-500 shrink-0" />
                <span>{renderInlineFragments(trimmed.slice(2), highlights)}</span>
              </div>
            );
          }
          if (trimmed.startsWith('[ ] ') || trimmed.startsWith('[x] ')) {
            const checked = trimmed.startsWith('[x] ');
            return (
              <label
                key={`${bIdx}-${lIdx}`}
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleCheckbox(lIdx);
                }}
                className="flex items-center gap-2 cursor-pointer"
              >
                <input
                  type="checkbox"
                  checked={checked}
                  readOnly
                  className="rounded border-gray-300 text-gray-800"
                />
                <span className={checked ? 'line-through text-gray-400' : ''}>
                  {renderInlineFragments(trimmed.slice(4), highlights)}
                </span>
              </label>
            );
          }
          if (trimmed.startsWith('> ')) {
            return (
              <blockquote
                key={`${bIdx}-${lIdx}`}
                className="border-l-2 border-gray-400 pl-2.5 italic text-gray-600"
              >
                {renderInlineFragments(trimmed.slice(2), highlights)}
              </blockquote>
            );
          }

          return (
            <p key={`${bIdx}-${lIdx}`}>
              {renderInlineFragments(line, highlights)}
            </p>
          );
        });
      })}
    </div>
  );
};

interface CanvasCardProps {
  card: CardData;
  isSelected: boolean;
  isMultiSelected: boolean;
  isConnectSource: boolean;
  backlinkCount: number;
  onSelect: (e: React.MouseEvent, cardId: string) => void;
  onDragEnd: () => void;
  onDoubleClickCard: (cardId: string) => void;
  onUpdate: (cardId: string, patch: Partial<CardData>) => void;
  onDelete: (cardId: string) => void;
  onDuplicate: (cardId: string) => void;
  onStartConnect: (cardId: string) => void;
  onOpenCardAI: (cardId: string) => void;
  onRunCardAction: (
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
  ) => Promise<void>;
}

export const CanvasCard: React.FC<CanvasCardProps> = ({
  card,
  isSelected,
  isMultiSelected,
  isConnectSource,
  backlinkCount,
  onSelect,
  onDragEnd,
  onDoubleClickCard,
  onUpdate,
  onDelete,
  onDuplicate,
  onStartConnect,
  onOpenCardAI,
  onRunCardAction,
}) => {
  const [hovered, setHovered] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [showColors, setShowColors] = useState(false);
  const [showTextHighlighter, setShowTextHighlighter] = useState(false);
  const [selectedSnippet, setSelectedSnippet] = useState('');
  const [showMore, setShowMore] = useState(false);
  const [isFullScreen, setIsFullScreen] = useState(false);
  const [copiedToast, setCopiedToast] = useState(false);
  const [slashMenu, setSlashMenu] = useState<'/' | '>' | null>(null);
  const [busyCmd, setBusyCmd] = useState<string | null>(null);
  const [linkDraft, setLinkDraft] = useState('');

  const bodyRef = useRef(null as HTMLTextAreaElement | null);
  const mediaUploadRef = useRef(null as HTMLInputElement | null);

  useEffect(() => {
    if (!isSelected) {
      setIsEditing(false);
      setSlashMenu(null);
      setSelectedSnippet('');
    }
  }, [isSelected]);

  useEffect(() => {
    if (isEditing && bodyRef.current) {
      bodyRef.current.focus();
      bodyRef.current.style.height = 'auto';
      bodyRef.current.style.height = `${Math.max(100, bodyRef.current.scrollHeight)}px`;
    }
  }, [isEditing, card.body]);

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

  const applySlashItem = (item: (typeof SLASH_ITEMS)[number]) => {
    const cleaned = card.body.replace(/\/$/, '');
    if (item.action === 'media') {
      onUpdate(card.id, {
        body: cleaned,
        showMediaPlaceholder: true,
        updatedAt: Date.now(),
      });
      setIsEditing(false);
    } else if (item.action === 'link') {
      onUpdate(card.id, {
        body: cleaned,
        showLinkPlaceholder: true,
        updatedAt: Date.now(),
      });
      setIsEditing(false);
    } else {
      onUpdate(card.id, { body: `${cleaned}${item.insert}`, updatedAt: Date.now() });
      bodyRef.current?.focus();
    }
    setSlashMenu(null);
  };

  const triggerAICommand = async (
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
    const cleaned = card.body.replace(/>$/, '').trim();
    onUpdate(card.id, { body: cleaned });
    setSlashMenu(null);
    setIsEditing(false);
    setBusyCmd(cmd);
    try {
      await onRunCardAction(card.id, cmd);
    } finally {
      setBusyCmd(null);
    }
  };

  const applyTextHighlight = (color: TextHighlightColor) => {
    const phrase =
      selectedSnippet.trim() || window.getSelection()?.toString().trim() || '';
    if (!phrase) return;
    const next: TextHighlightSpan = {
      id: `hl-${Date.now()}`,
      phrase,
      color,
    };
    onUpdate(card.id, {
      textHighlights: [...(card.textHighlights || []), next],
    });
    setSelectedSnippet('');
    setShowTextHighlighter(false);
    window.getSelection()?.removeAllRanges();
  };

  const handleImageDropOrPaste = (file?: File | null) => {
    if (!file || !file.type.startsWith('image/')) return;
    const reader = new FileReader();
    reader.onload = () => {
      onUpdate(card.id, {
        imageUrl: String(reader.result || ''),
        showMediaPlaceholder: false,
      });
    };
    reader.readAsDataURL(file);
  };

  const startResize = (e: React.MouseEvent) => {
    if (card.locked) return;
    e.stopPropagation();
    e.preventDefault();
    const startX = e.clientX;
    const startY = e.clientY;
    const startW = card.width || 276;
    const startH = card.height || 200;

    const onMove = (moveEvent: MouseEvent) => {
      const nextW = Math.max(220, startW + (moveEvent.clientX - startX));
      const nextH = Math.max(200, startH + (moveEvent.clientY - startY));
      onUpdate(card.id, { width: nextW, height: nextH });
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      onDragEnd();
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const showFloatingBar = (hovered || isSelected) && !isMultiSelected;

  if (card.isSkeleton) {
    return (
      <div
        style={{ width: card.width || 276, minHeight: 200 }}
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
      onDoubleClick={(e) => {
        e.stopPropagation();
        onDoubleClickCard(card.id);
      }}
      style={
        isFullScreen
          ? undefined
          : {
              width: card.width || 276,
              minHeight: Math.max(200, card.height || 200),
            }
      }
      className={`group relative rounded-2xl border transition-all duration-150 ${
        isEditing ? 'cursor-text' : 'cursor-default select-none'
      } ${PASTEL_BG[card.tint || 'default']} ${
        isFullScreen ? 'w-full max-w-2xl min-h-120 p-8 shadow-2xl' : 'p-4'
      } ${
        isConnectSource
          ? 'ring-2 ring-gray-800 shadow-md'
          : isSelected
            ? 'ring-1 ring-gray-800/45 shadow-md'
            : 'shadow-[0_1px_3px_rgba(0,0,0,0.03)] hover:shadow-md'
      }`}
    >
      {/* Single Note Hover / Selection Toolbar */}
      {showFloatingBar && (
        <div
          onMouseDown={(e) => e.stopPropagation()}
          className="absolute -top-10 left-0 z-30 flex items-center gap-0.5 rounded-full border border-gray-200/95 bg-white/95 px-2 py-1 shadow-md backdrop-blur-xs text-gray-700"
        >
          <button
            onClick={() => onOpenCardAI(card.id)}
            className="flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium text-gray-800 hover:bg-gray-100 transition"
            title="Ask Gemini about this note"
          >
            <Wand2 className="w-3.5 h-3.5 text-gray-700"/>
            <span>Ask Gemini</span>
          </button>

          {/* Pastel Note Color */}
          <div className="relative">
            <button
              onClick={() => {
                setShowColors((v) => !v);
                setShowTextHighlighter(false);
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
                      card.tint === sw.id ? 'ring-2 ring-gray-800' : ''
                    }`}
                  />
                ))}
              </div>
            )}
          </div>

          {/* Text Highlighter Swatches */}
          <div className="relative">
            <button
              onClick={() => {
                const sel = window.getSelection()?.toString().trim() || '';
                if (sel) setSelectedSnippet(sel);
                setShowTextHighlighter((v) => !v);
                setShowColors(false);
                setShowMore(false);
              }}
              className="rounded-full p-1.5 hover:bg-gray-100 text-gray-700"
              title="Highlight selected text"
            >
              <Highlighter className="w-3.5 h-3.5"/>
            </button>
            {showTextHighlighter && (
              <div className="absolute left-0 top-8 z-40 flex items-center gap-1.5 rounded-full border border-gray-200 bg-white px-2.5 py-1.5 shadow-lg">
                {TEXT_HIGHLIGHT_SWATCHES.map((sw) => (
                  <button
                    key={sw.id}
                    onClick={() => applyTextHighlight(sw.id)}
                    className={`h-4 w-4 rounded-full border border-gray-300 hover:scale-110 ${sw.dot}`}
                    title={`Highlight ${sw.id}`}
                  />
                ))}
              </div>
            )}
          </div>

          <button
            onClick={() => onDuplicate(card.id)}
            className="rounded-full p-1.5 hover:bg-gray-100 text-gray-700"
            title="Duplicate"
          >
            <Copy className="w-3.5 h-3.5"/>
          </button>

          <button
            onClick={() => onUpdate(card.id, { pinned: !card.pinned })}
            className={`rounded-full p-1.5 hover:bg-gray-100 ${
              card.pinned ? 'bg-gray-200 text-gray-900' : 'text-gray-700'
            }`}
            title={card.pinned ? 'Unpin' : 'Pin'}
          >
            <Pin className="w-3.5 h-3.5"/>
          </button>

          <button
            onClick={() => onStartConnect(card.id)}
            className="rounded-full p-1.5 hover:bg-gray-100 text-gray-700"
            title="Connect to another note"
          >
            <Spline className="w-3.5 h-3.5"/>
          </button>

          <button
            onClick={() => setIsFullScreen((v) => !v)}
            className="rounded-full p-1.5 hover:bg-gray-100 text-gray-700"
            title={isFullScreen ? 'Exit full screen' : 'Full screen'}
          >
            {isFullScreen ? (
              <Minimize2 className="w-3.5 h-3.5"/>
            ) : (
              <Maximize2 className="w-3.5 h-3.5"/>
            )}
          </button>

          <button
            onClick={() => onDelete(card.id)}
            className="rounded-full p-1.5 hover:bg-gray-100 text-gray-700"
            title="Delete"
          >
            <Trash2 className="w-3.5 h-3.5"/>
          </button>

          {/* "..." More */}
          <div className="relative">
            <button
              onClick={() => {
                setShowMore((v) => !v);
                setShowColors(false);
                setShowTextHighlighter(false);
              }}
              className="rounded-full p-1.5 hover:bg-gray-100 text-gray-700"
              title="More options"
            >
              <MoreHorizontal className="w-3.5 h-3.5"/>
            </button>

            {showMore && (
              <div className="absolute right-0 top-8 z-40 w-44 rounded-2xl border border-gray-200 bg-white p-1.5 shadow-xl text-xs text-gray-700">
                <button
                  onClick={() => {
                    onUpdate(card.id, { showMediaPlaceholder: true });
                    setShowMore(false);
                  }}
                  className="flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 hover:bg-gray-100"
                >
                  <ImagePlus className="w-3.5 h-3.5"/>
                  <span>Add Media Box</span>
                </button>
                <button
                  onClick={() => {
                    onUpdate(card.id, { showLinkPlaceholder: true });
                    setShowMore(false);
                  }}
                  className="flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 hover:bg-gray-100"
                >
                  <Link2 className="w-3.5 h-3.5"/>
                  <span>Add Link Card</span>
                </button>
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
                    <Check className="w-3.5 h-3.5 text-gray-800"/>
                  ) : (
                    <Copy className="w-3.5 h-3.5"/>
                  )}
                  <span>{copiedToast ? 'Copied' : 'Copy text'}</span>
                </button>
                <button
                  onClick={() => {
                    onUpdate(card.id, { saved: !card.saved });
                    setShowMore(false);
                  }}
                  className="flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 hover:bg-gray-100"
                >
                  <Bookmark className="w-3.5 h-3.5"/>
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
                    <Unlock className="w-3.5 h-3.5"/>
                  ) : (
                    <Lock className="w-3.5 h-3.5"/>
                  )}
                  <span>{card.locked ? 'Unlock' : 'Lock'}</span>
                </button>
                <button
                  onClick={() => {
                    const tag = window.prompt('Add tag:');
                    if (tag?.trim()) {
                      onUpdate(card.id, {
                        tags: [...new Set([...(card.tags || []), tag.trim()])],
                      });
                    }
                    setShowMore(false);
                  }}
                  className="flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 hover:bg-gray-100"
                >
                  <Tag className="w-3.5 h-3.5"/>
                  <span>Tag</span>
                </button>
                <button
                  onClick={() => {
                    const cite = window.prompt('Citation source:', card.sourceLabel || '');
                    if (cite !== null) {
                      onUpdate(card.id, { sourceLabel: cite, kind: 'citation' });
                    }
                    setShowMore(false);
                  }}
                  className="flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 hover:bg-gray-100"
                >
                  <Quote className="w-3.5 h-3.5"/>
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
                  <Download className="w-3.5 h-3.5"/>
                  <span>Export .md</span>
                </button>
                <div className="flex w-full items-center justify-between rounded-xl px-2.5 py-1.5 text-gray-500">
                  <span className="flex items-center gap-2">
                    <ArrowLeftRight className="w-3.5 h-3.5"/>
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
                  <EyeOff className="w-3.5 h-3.5"/>
                  <span>Hide</span>
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Right-Docked "/" Formatting & ">" AI Actions Menu (Never resizes canvas or pushes bottom dock) */}
      {slashMenu && (
        <div
          onMouseDown={(e) => e.stopPropagation()}
          className="absolute top-0 left-[calc(100%+10px)] z-50 w-56 rounded-2xl border border-gray-200 bg-white p-1.5 shadow-xl text-xs"
        >
          {slashMenu === '/' ? (
            <>
              <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-gray-400">
                Format, Media & LaTeX
              </div>
              {SLASH_ITEMS.map((item) => (
                <button
                  key={item.cmd}
                  onClick={() => applySlashItem(item)}
                  className="flex w-full items-center justify-between rounded-xl px-2.5 py-1.5 text-left hover:bg-gray-100 text-gray-700"
                >
                  <span>{item.label}</span>
                  <span className="font-mono text-[10px] text-gray-400">
                    {item.cmd}
                  </span>
                </button>
              ))}
            </>
          ) : (
            AI_CLASSIFIED_GROUPS.map((grp) => (
              <div key={grp.group} className="mb-1 last:mb-0">
                <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-gray-400">
                  {grp.group}
                </div>
                {grp.items.map((item) => (
                  <button
                    key={item.cmd}
                    onClick={() => triggerAICommand(item.cmd)}
                    className="flex w-full items-center justify-between rounded-xl px-2.5 py-1.5 text-left hover:bg-gray-100 text-gray-700"
                  >
                    <span>{busyCmd === item.cmd ? 'Running...' : item.label}</span>
                    <ArrowRight className="w-3 h-3 text-gray-500"/>
                  </button>
                ))}
              </div>
            ))
          )}
        </div>
      )}

      {/* Floating Text Selection Highlighter Bar when user selects text inside card */}
      {selectedSnippet && (
        <div
          onMouseDown={(e) => e.stopPropagation()}
          className="absolute -top-9 right-2 z-40 flex items-center gap-1 rounded-full border border-gray-200 bg-white px-2.5 py-1 shadow-md"
        >
          <span className="text-[10px] text-gray-500 mr-1">Highlight</span>
          {TEXT_HIGHLIGHT_SWATCHES.map((sw) => (
            <button
              key={sw.id}
              onClick={() => applyTextHighlight(sw.id)}
              className={`h-3.5 w-3.5 rounded-full border border-gray-300 hover:scale-110 ${sw.dot}`}
            />
          ))}
        </div>
      )}

      {/* Draft Card Badge */}
      {card.kind === 'draft' && (
        <div className="mb-2 flex items-center justify-between rounded-full bg-gray-900 px-2.5 py-1 text-[10px] font-medium text-white">
          <span className="flex items-center gap-1">
            <FileText className="w-3 h-3"/>
            <span>Draft Brief</span>
          </span>
          <span>Double-tap to write</span>
        </div>
      )}

      {/* Title (Default cursor on hover; I-beam cursor only when clicked) */}
      {isEditing ? (
        <input
          type="text"
          value={card.title}
          readOnly={card.locked}
          onMouseDown={(e) => e.stopPropagation()}
          onChange={(e) =>
            onUpdate(card.id, { title: e.target.value, updatedAt: Date.now() })
          }
          placeholder="Untitled"
          className="w-full bg-transparent text-[15px] font-semibold leading-snug text-gray-900 placeholder:text-gray-400 focus:outline-none mb-1.5 cursor-text"
        />
      ) : (
        <div
          onClick={(e) => {
            e.stopPropagation();
            if (!card.locked) setIsEditing(true);
          }}
          className="text-[15px] font-semibold leading-snug text-gray-900 mb-1.5 cursor-default"
        >
          {card.title || <span className="text-gray-400">Untitled</span>}
        </div>
      )}

      {/* Media Placeholder Box (Paste Ctrl+V or Upload Image) */}
      {card.showMediaPlaceholder && !card.imageUrl && (
        <div
          onMouseDown={(e) => e.stopPropagation()}
          onPaste={(e) => {
            const file = e.clipboardData?.files?.[0];
            handleImageDropOrPaste(file);
          }}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            handleImageDropOrPaste(e.dataTransfer?.files?.[0]);
          }}
          tabIndex={0}
          className="mb-2.5 flex flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed border-gray-300 bg-gray-50/80 p-4 text-center text-xs text-gray-500 focus:border-gray-700 focus:outline-none"
        >
          <Upload className="w-4 h-4 text-gray-600"/>
          <span>Paste image (Ctrl+V) or drop here</span>
          <div className="flex items-center gap-2 mt-1">
            <button
              onClick={() => mediaUploadRef.current?.click()}
              className="rounded-full bg-gray-900 px-3 py-1 text-[11px] text-white"
            >
              Choose file
            </button>
            <button
              onClick={() => onUpdate(card.id, { showMediaPlaceholder: false })}
              className="text-[11px] text-gray-400 hover:text-gray-700"
            >
              Cancel
            </button>
          </div>
          <input
            ref={mediaUploadRef}
            type="file"
            accept="image/*"
            onChange={(e) => handleImageDropOrPaste(e.target.files?.[0])}
            className="hidden"
          />
        </div>
      )}

      {/* Link Embed Placeholder */}
      {card.showLinkPlaceholder && (
        <div
          onMouseDown={(e) => e.stopPropagation()}
          className="mb-2.5 flex items-center gap-1.5 rounded-full border border-gray-200 bg-white px-3 py-1 text-xs"
        >
          <Link2 className="w-3.5 h-3.5 text-gray-500 shrink-0"/>
          <input
            autoFocus
            type="url"
            value={linkDraft}
            onChange={(e) => setLinkDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && linkDraft.trim()) {
                const cleanUrl = linkDraft.startsWith('http')
                  ? linkDraft.trim()
                  : `https://${linkDraft.trim()}`;
                onUpdate(card.id, {
                  sourceUrl: cleanUrl,
                  sourceLabel: cleanUrl.replace(/^https?:\/\//, '').slice(0, 34),
                  showLinkPlaceholder: false,
                });
                setLinkDraft('');
              }
            }}
            placeholder="Paste URL and press Enter..."
            className="flex-1 bg-transparent focus:outline-none text-gray-800"
          />
        </div>
      )}

      {/* Primary Visual Attachment */}
      {card.imageUrl && (
        <div className="mb-2.5 overflow-hidden rounded-xl border border-gray-200/70 bg-white">
          <img
            src={card.imageUrl}
            alt={card.title}
            className="w-full max-h-48 object-contain"
          />
        </div>
      )}

      {/* Embedded Images Gallery (For Synthesized Board Draft Cards) */}
      {card.attachedImages && card.attachedImages.length > 0 && (
        <div className="mb-2.5 grid grid-cols-2 gap-1.5">
          {card.attachedImages.map((img, i) => (
            <div
              key={i}
              className="overflow-hidden rounded-xl border border-gray-200/80 bg-white p-1"
            >
              <img
                src={img.url}
                alt={img.caption}
                className="h-20 w-full object-cover rounded-lg"
              />
              <div className="mt-1 truncate text-[10px] text-gray-500">
                {img.caption}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Body: Formatted View on Hover/Rest; Textarea only when Clicked */}
      {isEditing ? (
        <textarea
          ref={bodyRef}
          value={card.body}
          readOnly={card.locked}
          onMouseDown={(e) => e.stopPropagation()}
          onBlur={() => {
            if (!slashMenu) setIsEditing(false);
          }}
          onChange={(e) => handleBodyChange(e.target.value)}
          placeholder="/ to write   > for AI actions"
          rows={4}
          className="scrollbar-subtle w-full resize-none bg-transparent text-[13.5px] leading-relaxed text-gray-700 placeholder:text-gray-400 focus:outline-none cursor-text"
        />
      ) : (
        <div
          onClick={(e) => {
            e.stopPropagation();
            const sel = window.getSelection()?.toString().trim() || '';
            if (sel) {
              setSelectedSnippet(sel);
              return;
            }
            if (!card.locked) setIsEditing(true);
          }}
          onMouseUp={() => {
            const sel = window.getSelection()?.toString().trim() || '';
            if (sel) setSelectedSnippet(sel);
          }}
          className="min-h-24 cursor-default"
        >
          <FormattedCardBody
            body={card.body}
            highlights={card.textHighlights}
            onToggleCheckbox={(lineIdx) => {
              const lines = card.body.split('\n');
              const line = lines[lineIdx];
              if (!line) return;
              lines[lineIdx] = line.startsWith('[ ] ')
                ? line.replace('[ ] ', '[x] ')
                : line.replace('[x] ', '[ ] ');
              onUpdate(card.id, { body: lines.join('\n') });
            }}
          />
        </div>
      )}

      {/* Structured Concept Diagram Output */}
      {card.diagramNodes && card.diagramNodes.length > 0 && (
        <div className="mt-2.5 space-y-1.5">
          {card.diagramNodes.map((node, idx) => (
            <div
              key={node.id || idx}
              className="flex items-start gap-2 rounded-xl border border-gray-200/80 bg-white/80 p-2 text-[11px]"
            >
              <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-gray-800 text-[10px] font-medium text-white">
                {idx + 1}
              </span>
              <div>
                <div className="font-semibold text-gray-900">{node.label}</div>
                {node.detail && (
                  <div className="text-gray-600 mt-0.5">{node.detail}</div>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Interactive Container Output */}
      {card.interactiveData && (
        <div
          onMouseDown={(e) => e.stopPropagation()}
          className="mt-2.5 overflow-hidden rounded-xl border border-gray-200/90 bg-white/90 text-[11px]"
        >
          {card.interactiveData.kind === 'table' &&
          card.interactiveData.headers &&
          card.interactiveData.rows ? (
            <table className="w-full border-collapse text-left">
              <thead>
                <tr className="border-b border-gray-200 bg-gray-50/80">
                  {card.interactiveData.headers.map((h, i) => (
                    <th key={i} className="px-2 py-1.5 font-semibold text-gray-800">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {card.interactiveData.rows.map((row, rIdx) => (
                  <tr key={rIdx}>
                    {row.map((cell, cIdx) => (
                      <td key={cIdx} className="px-2 py-1.5 text-gray-700">
                        {cell}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <div className="p-2.5 space-y-1.5">
              {card.interactiveData.items?.map((it, idx) => (
                <label
                  key={idx}
                  className="flex items-center gap-2 cursor-pointer text-gray-700"
                >
                  <input
                    type="checkbox"
                    checked={it.checked}
                    onChange={() => {
                      const nextItems = card.interactiveData?.items?.map(
                        (item, i) =>
                          i === idx ? { ...item, checked: !item.checked } : item
                      );
                      onUpdate(card.id, {
                        interactiveData: {
                          kind: 'checklist',
                          items: nextItems,
                        },
                      });
                    }}
                    className="rounded border-gray-300 text-gray-800 focus:ring-0"
                  />
                  <span className={it.checked ? 'line-through text-gray-400' : ''}>
                    {it.label}
                  </span>
                </label>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Tags & Source Anchor Footer */}
      {((card.tags && card.tags.length > 0) || card.sourceLabel) && (
        <div className="mt-2.5 pt-2 border-t border-black/5 flex flex-wrap items-center justify-between gap-1 text-[11px] text-gray-400">
          <div className="flex flex-wrap gap-1">
            {card.tags?.map((t) => (
              <span
                key={t}
                className="rounded-full bg-black/4 px-2 py-0.5 text-[10px] text-gray-600"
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
              className="flex items-center gap-1 hover:text-gray-800 truncate max-w-44"
            >
              <ExternalLink className="w-3 h-3 shrink-0"/>
              <span className="truncate">{card.sourceLabel || card.sourceUrl}</span>
            </a>
          ) : (
            <span className="truncate max-w-44">{card.sourceLabel || ''}</span>
          )}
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
