import { initializeApp, getApps } from 'firebase/app';
import {
  getAI,
  getGenerativeModel,
  GoogleAIBackend,
  InferenceMode,
} from 'firebase/ai';
import {
  initializeAppCheck,
  ReCaptchaEnterpriseProvider,
} from 'firebase/app-check';
import type {
  DiagramNode,
  InferenceTier,
  InteractiveWidgetData,
} from '../types';

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY || '',
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || '',
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID || '',
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET || '',
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID || '',
  appId: import.meta.env.VITE_FIREBASE_APP_ID || '',
};

let aiInstance: ReturnType<typeof getAI> | null = null;

function ensureAI() {
  if (aiInstance) return aiInstance;
  if (!firebaseConfig.apiKey || !firebaseConfig.projectId) return null;

  const app = getApps().length ? getApps()[0] : initializeApp(firebaseConfig);

  if (typeof window !== 'undefined') {
    const debugToken = import.meta.env.VITE_APPCHECK_DEBUG_TOKEN;
    if (debugToken) {
      (self as unknown as Record<string, unknown>).FIREBASE_APPCHECK_DEBUG_TOKEN =
        debugToken === 'true' ? true : debugToken;
    }
    const siteKey = import.meta.env.VITE_RECAPTCHA_SITE_KEY;
    if (siteKey && !window.location.protocol.startsWith('chrome-extension')) {
      try {
        initializeAppCheck(app, {
          provider: new ReCaptchaEnterpriseProvider(siteKey),
          isTokenAutoRefreshEnabled: true,
        });
      } catch {
        // Already initialized
      }
    }
  }

  aiInstance = getAI(app, { backend: new GoogleAIBackend() });
  return aiInstance;
}

function withTimeout<T>(promise: Promise<T>, ms = 12000): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('AI request timed out')), ms);
    promise
      .then((val) => {
        clearTimeout(timer);
        resolve(val);
      })
      .catch((err) => {
        clearTimeout(timer);
        reject(err);
      });
  });
}

function cleanJson<T>(raw: string, fallback: T): T {
  try {
    const stripped = raw
      .replace(/^```json\s*/i, '')
      .replace(/^```\s*/i, '')
      .replace(/```$/i, '')
      .trim();
    return JSON.parse(stripped) as T;
  } catch {
    return fallback;
  }
}

async function runTextPrompt(params: {
  prompt: string;
  mode: 'PREFER_ON_DEVICE' | 'ONLY_IN_CLOUD';
  cloudModel?: string;
  timeoutMs?: number;
}): Promise<{ text: string; source: InferenceTier }> {
  const ai = ensureAI();
  const cloudModel = params.cloudModel || 'gemini-2.5-flash-lite';

  if (ai) {
    try {
      const model = getGenerativeModel(ai, {
        mode:
          params.mode === 'ONLY_IN_CLOUD'
            ? InferenceMode.ONLY_IN_CLOUD
            : InferenceMode.PREFER_ON_DEVICE,
        inCloudParams: { model: cloudModel },
        onDeviceParams: {
          createOptions: {
            expectedOutputs: [{ type: 'text', languages: ['en'] }],
          },
        },
      });

      const result = await withTimeout(
        model.generateContent(params.prompt),
        params.timeoutMs ?? 12000
      );
      const text = result.response.text();
      const rawSource = (result.response as unknown as { inferenceSource?: string })
        .inferenceSource;
      return {
        text,
        source: rawSource === 'ON_DEVICE' ? 'ON_DEVICE' : 'IN_CLOUD',
      };
    } catch {
      // Fall through
    }
  }

  const lm = (
    globalThis as unknown as {
      LanguageModel?: {
        availability: () => Promise<string>;
        create: (opts: unknown) => Promise<{
          prompt: (p: string) => Promise<string>;
          destroy?: () => void;
        }>;
      };
    }
  ).LanguageModel;

  if (lm && params.mode !== 'ONLY_IN_CLOUD') {
    try {
      const status = await lm.availability();
      if (status === 'available') {
        const session = await lm.create({
          expectedOutputs: [{ type: 'text', languages: ['en'] }],
        });
        const text = await withTimeout(session.prompt(params.prompt), 10000);
        session.destroy?.();
        return { text, source: 'ON_DEVICE' };
      }
    } catch {
      // Deterministic fallback below
    }
  }

  return { text: '', source: 'LOCAL_FALLBACK' };
}

export async function distillCapturedText(rawText: string, sourceTitle?: string) {
  const prompt = `Distill the following passage into a crisp research note. Return valid JSON only with keys "title" (max 6 words) and "summary" (2-3 clear sentences preserving key facts).
Source: ${sourceTitle || 'Note'}
Passage:
${rawText.slice(0, 3500)}`;

  const { text, source } = await runTextPrompt({
    prompt,
    mode: 'PREFER_ON_DEVICE',
    timeoutMs: 9000,
  });

  if (text) {
    const parsed = cleanJson<{ title?: string; summary?: string }>(text, {});
    if (parsed.title && parsed.summary) {
      return { title: parsed.title, body: parsed.summary, source };
    }
  }

  const sentences = rawText
    .replace(/\s+/g, ' ')
    .trim()
    .split(/(?<=[.!?])\s+/)
    .filter(Boolean);
  const title =
    sourceTitle?.slice(0, 48) ||
    sentences[0]?.split(' ').slice(0, 6).join(' ') ||
    'Captured Note';
  const body = sentences.slice(0, 3).join(' ') || rawText.slice(0, 280);
  return { title, body, source };
}

export async function generateStructuredDiagram(content: string): Promise<{
  title: string;
  nodes: DiagramNode[];
  source: InferenceTier;
}> {
  const prompt = `Synthesize these research notes into a clean 4-stage conceptual diagram. Return valid JSON only: {"title": "Short diagram title", "nodes": [{"label": "Stage 1", "detail": "concise detail"}, {"label": "Stage 2", "detail": "concise detail"}, {"label": "Stage 3", "detail": "concise detail"}, {"label": "Stage 4", "detail": "concise detail"}]}.
Notes:
${content.slice(0, 4000)}`;

  const { text, source } = await runTextPrompt({
    prompt,
    mode: 'ONLY_IN_CLOUD',
    cloudModel: 'gemini-2.5-flash-lite',
  });

  if (text) {
    const parsed = cleanJson<{
      title?: string;
      nodes?: { label: string; detail?: string }[];
    }>(text, {});
    if (Array.isArray(parsed.nodes) && parsed.nodes.length >= 2) {
      return {
        title: parsed.title || 'Concept Diagram',
        nodes: parsed.nodes.slice(0, 5).map((n, idx) => ({
          id: `dn-${idx}`,
          label: n.label,
          detail: n.detail,
        })),
        source,
      };
    }
  }

  const lines = content
    .replace(/^#+\s*/gm, '')
    .split(/\n+|(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 6)
    .slice(0, 4);

  return {
    title: 'Concept Synthesis Diagram',
    nodes: (
      lines.length ? lines : ['Core Premise', 'Key Mechanism', 'Evidence', 'Conclusion']
    ).map((line, i) => ({
      id: `dn-${i}`,
      label: `Stage ${i + 1}`,
      detail: line.slice(0, 90),
    })),
    source,
  };
}

// Always renders a valid base64-encoded PNG/SVG visual so <img> never breaks
export async function generateVisualIllustration(topic: string): Promise<{
  title: string;
  imageUrl: string;
  caption: string;
  source: InferenceTier;
}> {
  const prompt = `Extract 3 short node labels (2-3 words each) illustrating "${topic.slice(
    0,
    200
  )}". Return JSON only: {"title": "Visual Title", "nodes": ["Node 1", "Node 2", "Node 3"]}.`;

  const { text, source } = await runTextPrompt({
    prompt,
    mode: 'PREFER_ON_DEVICE',
    timeoutMs: 8000,
  });

  const parsed = cleanJson<{ title?: string; nodes?: string[] }>(text, {});
  const cleanTitle = (parsed.title || topic.replace(/^#+\s*/gm, '').trim() || 'Visual Synthesis').slice(0, 36);
  const labels =
    Array.isArray(parsed.nodes) && parsed.nodes.length >= 3
      ? parsed.nodes.slice(0, 3).map((s) => s.slice(0, 18))
      : ['Premise', 'Mechanism', 'Synthesis'];

  const canvas = document.createElement('canvas');
  canvas.width = 560;
  canvas.height = 280;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#faf6ee';
    ctx.fillRect(0, 0, 560, 280);

    // Subtle border
    ctx.strokeStyle = '#e5dccb';
    ctx.lineWidth = 2;
    ctx.strokeRect(1, 1, 558, 278);

    // Connecting lines
    ctx.strokeStyle = '#4b5563';
    ctx.lineWidth = 1.8;
    ctx.setLineDash([5, 4]);
    ctx.beginPath();
    ctx.moveTo(120, 132);
    ctx.lineTo(280, 132);
    ctx.lineTo(440, 132);
    ctx.stroke();
    ctx.setLineDash([]);

    // 3 Editorial Circles
    const xs = [120, 280, 440];
    xs.forEach((cx, idx) => {
      ctx.fillStyle = idx === 1 ? '#ffffff' : '#f3ede0';
      ctx.beginPath();
      ctx.arc(cx, 132, 52, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#374151';
      ctx.lineWidth = 1.8;
      ctx.stroke();

      ctx.fillStyle = '#1f2937';
      ctx.font = '600 13px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(labels[idx] || `Node ${idx + 1}`, cx, 136);
    });

    ctx.fillStyle = '#6b7280';
    ctx.font = '500 12px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(cleanTitle, 280, 242);
  }

  return {
    title: cleanTitle,
    imageUrl: canvas.toDataURL('image/png'),
    caption: `Visual synthesis: ${cleanTitle}`,
    source,
  };
}

export async function generateInteractiveContainer(content: string): Promise<{
  title: string;
  widget: InteractiveWidgetData;
  source: InferenceTier;
}> {
  const prompt = `Convert this note into a compact interactive comparison table. Return valid JSON only: {"title": "Comparison Matrix", "headers": ["Dimension", "Aspect A", "Aspect B"], "rows": [["Row 1", "Detail", "Detail"], ["Row 2", "Detail", "Detail"], ["Row 3", "Detail", "Detail"]]}.
Text:
${content.slice(0, 2500)}`;

  const { text, source } = await runTextPrompt({
    prompt,
    mode: 'PREFER_ON_DEVICE',
  });

  if (text) {
    const parsed = cleanJson<{
      title?: string;
      headers?: string[];
      rows?: string[][];
    }>(text, {});
    if (Array.isArray(parsed.headers) && Array.isArray(parsed.rows)) {
      return {
        title: parsed.title || 'Comparison Table',
        widget: {
          kind: 'table',
          headers: parsed.headers.slice(0, 4),
          rows: parsed.rows.slice(0, 5),
        },
        source,
      };
    }
  }

  return {
    title: 'Interactive Checklist',
    widget: {
      kind: 'checklist',
      items: [
        { label: 'Verify primary source claim', checked: true },
        { label: 'Cross-check counter-evidence', checked: false },
        { label: 'Synthesize into Draft Studio', checked: false },
      ],
    },
    source,
  };
}

export async function runSpatialTriangulation(params: {
  mode: 'cluster' | 'contradictions' | 'questions' | 'custom';
  customPrompt?: string;
  nearbyCards: { title: string; body: string }[];
}): Promise<{ title: string; body: string; source: InferenceTier }> {
  const context = params.nearbyCards
    .map((c, i) => `[${i + 1}] ${c.title}: ${c.body}`)
    .join('\n');

  const taskInstruction =
    params.mode === 'contradictions'
      ? 'Surface the sharpest contradiction, tension, or boundary condition across these nearby notes.'
      : params.mode === 'questions'
        ? 'Map 3 high-leverage next research questions exposed by the gaps in these nearby notes.'
        : params.mode === 'custom' && params.customPrompt
          ? params.customPrompt
          : 'Synthesize the unifying thesis and hidden mechanism linking this cluster of notes.';

  const prompt = `${taskInstruction}
Return valid JSON only with keys "title" (max 6 words) and "summary" (2-3 crisp sentences or bullet points).
Nearby Notes:
${context || '(Empty canvas area)'}`;

  const { text, source } = await runTextPrompt({
    prompt,
    mode: 'ONLY_IN_CLOUD',
    cloudModel: 'gemini-2.5-flash-lite',
  });

  if (text) {
    const parsed = cleanJson<{ title?: string; summary?: string }>(text, {});
    if (parsed.title && parsed.summary) {
      return { title: parsed.title, body: parsed.summary, source };
    }
  }

  if (params.customPrompt && params.nearbyCards.length === 0) {
    return distillCapturedText(params.customPrompt);
  }

  return {
    title:
      params.mode === 'contradictions'
        ? 'Key Contradictions'
        : params.mode === 'questions'
          ? 'Next Research Questions'
          : 'Cluster Synthesis',
    body:
      params.nearbyCards.length >= 2
        ? `• Links "${params.nearbyCards[0].title}" with "${params.nearbyCards[1].title}".\n• Identifies shared structural trade-offs across the cluster.`
        : 'Place two or more notes nearby and double-tap between them to synthesize connections, contradictions, or next questions.',
    source,
  };
}

export async function runInlineCursorAI(params: {
  command: 'summarize' | 'continue' | 'counter' | 'questions' | 'latex';
  text: string;
}): Promise<{ output: string; source: InferenceTier }> {
  const instructions: Record<typeof params.command, string> = {
    summarize: 'Summarize this text into 3 crisp bullet points starting with "- ".',
    continue: 'Continue the thought in 2 concise, insightful sentences.',
    counter: 'Write a 2-sentence counter-argument or edge case that challenges this claim.',
    questions: 'List 2 sharp, unanswered research questions raised by this text starting with "- ".',
    latex: 'Convert the mathematical expression or concept in this text into clean LaTeX wrapped in $$ ... $$. Return only the LaTeX block.',
  };

  const { text, source } = await runTextPrompt({
    prompt: `${instructions[params.command]}\nText:\n${params.text.slice(0, 2500)}`,
    mode: 'PREFER_ON_DEVICE',
  });

  const fallback =
    params.command === 'latex'
      ? `$$\\int_{a}^{b} f(x)\\,dx = F(b) - F(a)$$`
      : `- ${params.text.trim().slice(0, 140)}`;

  return {
    output: text.trim() || fallback,
    source,
  };
}

export async function runScopedContextChat(params: {
  question: string;
  scopeTitle: string;
  contextBlocks: { id: string; title: string; body: string }[];
  history: { role: 'user' | 'assistant'; text: string }[];
}): Promise<{ answer: string; source: InferenceTier }> {
  const contextText = params.contextBlocks
    .map((b, idx) => `[${idx + 1}] ${b.title}: ${b.body}`)
    .join('\n\n');

  const historyText = params.history
    .slice(-6)
    .map((m) => `${m.role === 'user' ? 'User' : 'Gemini'}: ${m.text}`)
    .join('\n');

  const prompt = `You are a strictly bounded research assistant inside Weave for "${params.scopeTitle}".
Answer ONLY using the provided context notes below. Cite sources inline like [1], [2].

Context:
${contextText || '(No notes in this scope yet)'}

Conversation:
${historyText}
User: ${params.question}
Gemini:`;

  const { text, source } = await runTextPrompt({
    prompt,
    mode: 'ONLY_IN_CLOUD',
    cloudModel: 'gemini-2.5-flash-lite',
  });

  if (text.trim()) {
    return { answer: text.trim(), source };
  }

  const topMatch = params.contextBlocks[0];
  return {
    answer: topMatch
      ? `Based on "${topMatch.title}" [1]: ${topMatch.body.slice(0, 180)}`
      : 'Add a note or PDF excerpt to this scope first so I can answer from your sources.',
    source,
  };
}

export async function extractKeyPointsFromSource(params: {
  sourceText: string;
  sourceLabel: string;
}): Promise<{ title: string; body: string }[]> {
  const prompt = `Extract up to 4 important distinct insights from this text. Return valid JSON only: {"items": [{"title": "Short title", "body": "2-sentence explanation"}]}.
Source (${params.sourceLabel}):
${params.sourceText.slice(0, 6000)}`;

  const { text } = await runTextPrompt({
    prompt,
    mode: 'PREFER_ON_DEVICE',
  });

  if (text) {
    const parsed = cleanJson<{ items?: { title: string; body: string }[] }>(
      text,
      {}
    );
    if (Array.isArray(parsed.items) && parsed.items.length > 0) {
      return parsed.items.slice(0, 4);
    }
  }

  const chunks = params.sourceText
    .split(/\n{2,}|(?<=[.!?])\s+(?=[A-Z])/)
    .map((c) => c.trim())
    .filter((c) => c.length > 20)
    .slice(0, 3);

  if (chunks.length === 0) {
    return [
      {
        title: params.sourceLabel || 'Key Insight',
        body: params.sourceText.slice(0, 240),
      },
    ];
  }

  return chunks.map((chunk, i) => ({
    title: `${params.sourceLabel || 'Note'} · ${i + 1}`,
    body: chunk.slice(0, 240),
  }));
}

export async function synthesizeBoardBrief(params: {
  boardTitle: string;
  cards: { id: string; title: string; body: string; sourceLabel?: string }[];
}): Promise<{
  markdown: string;
  citations: { index: number; cardId: string; label: string }[];
  source: InferenceTier;
}> {
  const prepared = params.cards.map((c, idx) => ({
    index: idx + 1,
    cardId: c.id,
    title: c.title,
    label: c.sourceLabel || c.title,
    body: c.body,
  }));

  const prompt = `Synthesize these research notes from Spatial Board "${params.boardTitle}" into a clear Markdown brief. Every paragraph MUST include inline source citations like [1], [2] matching the numbered notes below:
${prepared.map((c) => `[${c.index}] ${c.title}: ${c.body}`).join('\n\n')}`;

  const { text, source } = await runTextPrompt({
    prompt,
    mode: 'ONLY_IN_CLOUD',
    cloudModel: 'gemini-2.5-flash-lite',
  });

  const fallbackMd = `# ${params.boardTitle}\n\n${prepared
    .map((c) => `### ${c.title} [${c.index}]\n${c.body} [${c.index}]`)
    .join('\n\n')}`;

  return {
    markdown: text.trim() || fallbackMd,
    citations: prepared.map((c) => ({
      index: c.index,
      cardId: c.cardId,
      label: c.label,
    })),
    source,
  };
}

export async function analyzeUploadedImage(params: {
  dataUrl: string;
  fileName: string;
}): Promise<{ title: string; body: string; source: InferenceTier }> {
  const ai = ensureAI();
  const base64 = params.dataUrl.split(',')[1] || '';
  const mimeType = params.dataUrl.match(/^data:(.*?);/)?.[1] || 'image/png';

  if (ai && base64) {
    try {
      const model = getGenerativeModel(ai, {
        mode: InferenceMode.ONLY_IN_CLOUD,
        inCloudParams: { model: 'gemini-2.5-flash' },
      });
      const result = await withTimeout(
        model.generateContent([
          'Analyze this visual diagram or figure. Return valid JSON only: {"title": "Concise 4-6 word title", "body": "2-sentence explanation and caption of what it depicts"}.',
          { type: 'inlineData', inlineData: { data: base64, mimeType } },
        ]),
        15000
      );
      const parsed = cleanJson<{ title?: string; body?: string }>(
        result.response.text(),
        {}
      );
      if (parsed.title && parsed.body) {
        return { title: parsed.title, body: parsed.body, source: 'IN_CLOUD' };
      }
    } catch {
      // Fallback below
    }
  }

  return {
    title: params.fileName.replace(/\.[^.]+$/, '') || 'Visual Note',
    body: 'Visual figure captured for spatial synthesis.',
    source: 'LOCAL_FALLBACK',
  };
}