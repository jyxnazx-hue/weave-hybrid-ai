export type CardKind = 'note' | 'diagram' | 'citation' | 'highlight' | 'annotate';

export type InferenceTier = 'ON_DEVICE' | 'IN_CLOUD' | 'LOCAL_FALLBACK';

export type PastelTint =
  | 'default'
  | 'cream'
  | 'pink'
  | 'sky'
  | 'sage'
  | 'lavender';

export interface VoiceAttachment {
  id: string;
  audioUrl?: string;
  transcript: string;
  durationSec: number;
  createdAt: number;
}

export interface MicroFlowNode {
  id: string;
  label: string;
  detail?: string;
}

export interface CardData {
  id: string;
  title: string;
  body: string;
  kind: CardKind;
  x: number;
  y: number;
  width: number;
  height: number;
  boardId?: string;
  tint?: PastelTint;
  sourceUrl?: string;
  sourceLabel?: string;
  imageUrl?: string;
  tags?: string[];
  pinned?: boolean;
  saved?: boolean;
  locked?: boolean;
  hidden?: boolean;
  aiGenerated?: boolean;
  inLibraryOnly?: boolean;
  xrayPoints?: string[];
  microFlow?: MicroFlowNode[];
  voiceNotes?: VoiceAttachment[];
  isSkeleton?: boolean;
  inferenceSource?: InferenceTier;
  createdAt: number;
  updatedAt: number;
}

export interface SpatialBoard {
  id: string;
  title: string;
  x: number;
  y: number;
  width: number;
  height: number;
  tint?: PastelTint;
  tags?: string[];
  pinned?: boolean;
  saved?: boolean;
}

export interface ConnectorEdge {
  id: string;
  fromCardId: string;
  toCardId: string;
  label?: string;
}

export interface DrawStroke {
  id: string;
  points: { x: number; y: number }[];
}

export interface ResourceItem {
  id: string;
  name: string;
  type: 'pdf' | 'webpage' | 'image' | 'voice';
  anchor: string;
  cardId?: string;
  addedAt: number;
}

export interface RouterTraceEntry {
  id: string;
  action: string;
  modelLabel: string;
  source: InferenceTier;
  latencyMs: number;
  timestamp: number;
}

export type CanvasTool =
  | 'select'
  | 'pan'
  | 'lasso'
  | 'connect'
  | 'board'
  | 'draw';

export type TopFilterTab =
  | 'all'
  | 'boards'
  | 'ai-notes'
  | 'pinned'
  | 'tags'
  | 'saved'
  | 'ai-chats';

export type AppViewMode = 'canvas' | 'sidepanel' | 'draft';