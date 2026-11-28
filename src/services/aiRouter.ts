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
import type { InferenceTier, MicroFlowNode, RouterTraceEntry } from '../types';

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY || '',
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || '',
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID || '',
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET || '',
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID || '',
  appId: import.meta.env.VITE_FIREBASE_APP_ID || '',
};

let aiInstance: ReturnType<typeof getAI> | null = null;
const traceListeners = new Set<(entry: RouterTraceEntry) => void>();

export function subscribeRouterTrace(listener: (entry: RouterTraceEntry) => void) {
  traceListeners.add(listener);
  return () => {
    traceListeners.delete(listener);
  };
}

function emitTrace(entry: Omit<RouterTraceEntry, 'id' | 'timestamp'>) {
  const full: RouterTraceEntry = {
    ...entry,
    id: `trace-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    timestamp: Date.now(),
  };
  traceListeners.forEach((fn) => fn(full));
}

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
  action: string;
  prompt: string;
  mode: 'PREFER_ON_DEVICE' | 'ONLY_ON_DEVICE' | 'ONLY_IN_CLOUD';
  cloudModel?: string;
  timeoutMs?: number;
}): Promise<{ text: string; source: InferenceTier }> {
  const start = performance.now();
  const ai = ensureAI();
  const cloudModel = params.cloudModel || 'gemini-2.5-flash-lite';

  if (ai) {
    try {
      const inferenceMode =
        params.mode === 'ONLY_ON_DEVICE'
          ? InferenceMode.ONLY_ON_DEVICE
          : params.mode === 'ONLY_IN_CLOUD'
            ? InferenceMode.ONLY_IN_CLOUD
            : InferenceMode.PREFER_ON_DEVICE;

      const model = getGenerativeModel(ai, {
        mode: inferenceMode,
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
      const source: InferenceTier =
        rawSource === 'ON_DEVICE' ? 'ON_DEVICE' : 'IN_CLOUD';

      emitTrace({
        action: params.action,
        modelLabel:
          source === 'ON_DEVICE' ? 'Gemini Nano (Local)' : `${cloudModel} (Cloud)`,
        source,
        latencyMs: Math.round(performance.now() - start),
      });

      return { text, source };
    } catch (err) {
      if (params.mode === 'ONLY_ON_DEVICE') {
        throw err;
      }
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
        emitTrace({
          action: params.action,
          modelLabel: 'Gemini Nano (Chrome Built-in)',
          source: 'ON_DEVICE',
          latencyMs: Math.round(performance.now() - start),
        });
        return { text, source: 'ON_DEVICE' };
      }
    } catch {
      // Fall through to deterministic local fallback
    }
  }

  emitTrace({
    action: params.action,
    modelLabel: 'Local Heuristic Fallback',
    source: 'LOCAL_FALLBACK',
    latencyMs: Math.round(performance.now() - start),
  });
  return { text: '', source: 'LOCAL_FALLBACK' };
}

export async function distillCapturedText(rawText: string, sourceTitle?: string) {
  const prompt = `Distill the following passage into a crisp research note. Return valid JSON only with keys "title" (max 6 words) and "summary" (2-3 clear sentences preserving key facts).
Source: ${sourceTitle || 'Note'}
Passage:
${rawText.slice(0, 3500)}`;

  const { text, source } = await runTextPrompt({
    action: 'Distill Note',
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
    'Untitled Note';
  const body = sentences.slice(0, 3).join(' ') || rawText.slice(0, 280);
  return { title, body, source };
}

export async function runJargonXRay(content: string): Promise<{
  points: string[];
  source: InferenceTier;
}> {
  const prompt = `Translate this passage into 3 crisp, plain-English bullet points. Return valid JSON only: {"points": ["point 1", "point 2", "point 3"]}.
Text:
${content.slice(0, 2500)}`;

  const { text, source } = await runTextPrompt({
    action: 'Jargon X-Ray',
    prompt,
    mode: 'PREFER_ON_DEVICE',
  });

  if (text) {
    const parsed = cleanJson<{ points?: string[] }>(text, {});
    if (Array.isArray(parsed.points) && parsed.points.length > 0) {
      return { points: parsed.points.slice(0, 3), source };
    }
  }

  const parts = content
    .split(/[.!?]+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 10)
    .slice(0, 3);
  return {
    points: parts.length ? parts : [content.slice(0, 140)],
    source,
  };
}

export async function runMicroFlow(content: string): Promise<{
  nodes: MicroFlowNode[];
  source: InferenceTier;
}> {
  const prompt = `Convert this concept into a 3-step causal flow (Input -> Mechanism -> Outcome). Return valid JSON only: {"nodes": [{"label": "Step 1", "detail": "short"}, {"label": "Step 2", "detail": "short"}, {"label": "Step 3", "detail": "short"}]}.
Text:
${content.slice(0, 2500)}`;

  const { text, source } = await runTextPrompt({
    action: '3-Box Micro-Flow',
    prompt,
    mode: 'PREFER_ON_DEVICE',
  });

  if (text) {
    const parsed = cleanJson<{ nodes?: { label: string; detail?: string }[] }>(
      text,
      {}
    );
    if (Array.isArray(parsed.nodes) && parsed.nodes.length >= 2) {
      return {
        nodes: parsed.nodes.slice(0, 4).map((n, idx) => ({
          id: `mf-${idx}`,
          label: n.label,
          detail: n.detail,
        })),
        source,
      };
    }
  }

  return {
    nodes: [
      { id: 'mf-0', label: 'Premise', detail: 'Initial condition' },
      { id: 'mf-1', label: 'Mechanism', detail: 'Core transformation' },
      { id: 'mf-2', label: 'Outcome', detail: 'Resulting claim' },
    ],
    source,
  };
}

export async function runInlineCursorAI(params: {
  command:
    | 'simplify'
    | 'distill'
    | 'continue'
    | 'counter'
    | 'questions'
    | 'latex';
  text: string;
}): Promise<{ output: string; source: InferenceTier }> {
  const instructions: Record<typeof params.command, string> = {
    simplify: 'Rewrite the text into 3 plain-English bullet points.',
    distill: 'Condense the text into 1 sharp, single-sentence core claim.',
    continue: 'Continue the thought in 2 concise, insightful sentences.',
    counter: 'Write a 2-sentence counter-argument or edge case that challenges this claim.',
    questions: 'List 2 sharp, unanswered research questions raised by this text.',
    latex: 'Convert the mathematical expression or concept in this text into clean LaTeX wrapped in $$ ... $$. Return only the LaTeX block.',
  };

  const { text, source } = await runTextPrompt({
    action: `>${params.command}`,
    prompt: `${instructions[params.command]}\nText:\n${params.text.slice(0, 2500)}`,
    mode: 'PREFER_ON_DEVICE',
  });

  const fallback =
    params.command === 'latex'
      ? `$$${params.text.trim() || 'E = mc^2'}$$`
      : `${params.text.trim()}\n• Refined takeaway.`;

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
Answer ONLY using the provided context cards below. Cite sources inline like [1], [2]. If the answer is not in the provided context, say so clearly.

Context:
${contextText || '(No notes in this scope yet)'}

Conversation:
${historyText}
User: ${params.question}
Gemini:`;

  const { text, source } = await runTextPrompt({
    action: `Scoped Chat (${params.scopeTitle})`,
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
      ? `From "${topMatch.title}" [1]: ${topMatch.body.slice(0, 180)}`
      : 'Add a note or PDF excerpt to this scope first so I can answer strictly from your sources.',
    source,
  };
}

export async function extractKeyPointsFromSource(params: {
  sourceText: string;
  sourceLabel: string;
}): Promise<{ title: string; body: string }[]> {
  const prompt = `Extract up to 3 important distinct insights from this text. Return valid JSON only: {"items": [{"title": "Short title", "body": "2-sentence explanation"}]}.
Source (${params.sourceLabel}):
${params.sourceText.slice(0, 6000)}`;

  const { text } = await runTextPrompt({
    action: 'Extract Key Points',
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

  const prompt = `Synthesize these research notes from Spatial Board "${params.boardTitle}" into a clear Markdown brief with inline citations like [1], [2]:
${prepared.map((c) => `[${c.index}] ${c.title}: ${c.body}`).join('\n\n')}`;

  const { text, source } = await runTextPrompt({
    action: 'Draft Studio Synthesis',
    prompt,
    mode: 'ONLY_IN_CLOUD',
    cloudModel: 'gemini-2.5-flash-lite',
  });

  const fallbackMd = `# ${params.boardTitle}\n\n${prepared
    .map((c) => `### ${c.title} [${c.index}]\n${c.body}`)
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
  const start = performance.now();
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
          'Analyze this visual diagram or figure. Return valid JSON only: {"title": "Concise 4-6 word title", "body": "2-sentence explanation of what it depicts"}.',
          { type: 'inlineData', inlineData: { data: base64, mimeType } },
        ]),
        15000
      );
      const parsed = cleanJson<{ title?: string; body?: string }>(
        result.response.text(),
        {}
      );
      emitTrace({
        action: 'Visual Deconstruct',
        modelLabel: 'Gemini 2.5 Flash',
        source: 'IN_CLOUD',
        latencyMs: Math.round(performance.now() - start),
      });
      if (parsed.title && parsed.body) {
        return { title: parsed.title, body: parsed.body, source: 'IN_CLOUD' };
      }
    } catch {
      // Fallback below
    }
  }

  return {
    title: params.fileName.replace(/\.[^.]+$/, '') || 'Visual Note',
    body: 'Visual attached to board for spatial comparison.',
    source: 'LOCAL_FALLBACK',
  };
}