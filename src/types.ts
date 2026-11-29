export type CardKind =
  | 'note'
  | 'diagram'
  | 'image'
  | 'interactive'
  | 'draft'
  | 'citation'
  | 'highlight'
  | 'annotate';

export type InferenceTier = 'ON_DEVICE' | 'IN_CLOUD' | 'LOCAL_FALLBACK';

export type PastelTint =
  | 'default'
  | 'cream'
  | 'pink'
  | 'sky'
  | 'sage'
  | 'lavender';

export type TextHighlightColor = 'amber' | 'rose' | 'sky' | 'mint' | 'violet';

export interface TextHighlightSpan {
  id: string;
  phrase: string;
  color: TextHighlightColor;
}

export interface DiagramNode {
  id: string;
  label: string;
  detail?: string;
}

export interface InteractiveWidgetData {
  kind: 'table' | 'checklist';
  headers?: string[];
  rows?: string[][];
  items?: { label: string; checked: boolean }[];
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
  showMediaPlaceholder?: boolean;
  showLinkPlaceholder?: boolean;
  textHighlights?: TextHighlightSpan[];
  attachedImages?: { url: string; caption: string }[];
  diagramNodes?: DiagramNode[];
  interactiveData?: InteractiveWidgetData;
  draftMarkdown?: string;
  draftCitations?: { index: number; cardId: string; label: string }[];
  tags?: string[];
  pinned?: boolean;
  saved?: boolean;
  locked?: boolean;
  hidden?: boolean;
  aiGenerated?: boolean;
  inCaptureStream?: boolean;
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

export interface HighlightZone {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ResourceItem {
  id: string;
  name: string;
  type: 'pdf' | 'webpage' | 'image';
  anchor: string;
  cardId?: string;
  addedAt: number;
}

export type CanvasTool =
  | 'select'
  | 'pan'
  | 'lasso'
  | 'connect'
  | 'draw'
  | 'highlight';

export type AppViewMode = 'canvas' | 'sidepanel' | 'draft';