
// ============================================================
// KSP CRIME INTELLIGENCE — AI Provider (free / OpenAI-compatible)
// ------------------------------------------------------------
// The reasoning "brain" behind the conversational assistant.
//
//   * DEFAULT: no configuration -> the deterministic OFFLINE engine
//     runs (zero keys, zero cost, fully free).
//   * OPTIONAL: set LLM_BASE_URL / LLM_API_KEY / LLM_MODEL to any
//     OpenAI-compatible endpoint for free-form natural language:
//       - Ollama  (100% local & free): http://localhost:11434/v1
//       - Groq    (free cloud tier)   : https://api.groq.com/openai/v1
//       - HF router / OpenRouter / LM Studio, etc.
//
// No proprietary SDK and no paid API are required.
//   isLlmEnabled() -> boolean
//   planJson({ system, messages, schema }) -> parsed JSON object
//   answerText({ system, messages })        -> string
// ============================================================

// Configuration from environment variables only.
// Never hardcode API keys in source code.
const BASE_URL = process.env.LLM_BASE_URL || 'https://openrouter.ai/api/v1';

const API_KEY =
  process.env.LLM_API_KEY ||
  process.env.OPENROUTER_API_KEY ||
  '';

const MODEL =
  process.env.LLM_MODEL ||
  process.env.OPENROUTER_MODEL ||
  'google/gemini-2.5-flash';

function isLlmEnabled() {
  return Boolean(API_KEY && API_KEY !== 'none' && BASE_URL);
}

function extractJson(text) {
  let t = String(text).trim();
  t = t.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();

  const a = t.indexOf('{');
  const b = t.lastIndexOf('}');

  if (a >= 0 && b > a) {
    t = t.slice(a, b + 1);
  }

  return t;
}

async function chat({ system, messages, jsonMode, maxTokens = 150 }) {
  // Cap at 50 tokens to fit user's low credits.
  const finalMaxTokens = Math.min(maxTokens, 50);

  // Inject conciseness instruction to model.
  const concisenessSystem = jsonMode
    ? system
    : `${system}\nCRITICAL: Be extremely concise. Keep output under 2 sentences or short bullet points. Avoid introductory/concluding prose.`;

  const body = {
    model: MODEL,
    messages: [
      { role: 'system', content: concisenessSystem },
      ...messages,
    ],
    max_tokens: finalMaxTokens,
    temperature: 0.1,
  };

  if (jsonMode) {
    body.response_format = { type: 'json_object' };
  }

  // If no API key is configured, use the local/free fallback.
  if (!isLlmEnabled()) {
    console.warn('No LLM API key configured. Trying fallback models...');
    return await callOllamaOrFreeModel(system, messages, jsonMode);
  }

  try {
    const res = await fetch(
      `${BASE_URL.replace(/\/$/, '')}/chat/completions`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${API_KEY}`,
          'HTTP-Referer': 'https://github.com/karthikj30/crimeintel-ai',
          'X-Title': 'CrimeScope AI',
        },
        body: JSON.stringify(body),
      }
    );

    if (res.status === 402 || !res.ok) {
      console.warn(
        `Primary model failed with status ${res.status}. Trying fallback...`
      );

      return await callOllamaOrFreeModel(system, messages, jsonMode);
    }

    const j = await res.json();

    if (j.error && j.error.code === 402) {
      console.warn(
        'OpenRouter returned 402 error. Trying fallback...'
      );

      return await callOllamaOrFreeModel(system, messages, jsonMode);
    }

    return j.choices?.[0]?.message?.content || '';

  } catch (err) {
    console.warn(
      'Primary model request failed. Trying fallback...',
      err.message
    );

    return await callOllamaOrFreeModel(system, messages, jsonMode);
  }
}

async function callOllamaOrFreeModel(system, messages, jsonMode) {

  // Try local Ollama first.
  try {
    const concisenessSystem = jsonMode
      ? system
      : `${system}\nCRITICAL: Be extremely concise. Keep output under 2 sentences or short bullet points. Avoid introductory/concluding prose.`;

    const body = {
      model: 'llama3.2',
      messages: [
        { role: 'system', content: concisenessSystem },
        ...messages,
      ],
      max_tokens: 250,
      temperature: 0.1,
    };

    if (jsonMode) {
      body.response_format = { type: 'json_object' };
    }

    const res = await fetch(
      'http://localhost:11434/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      }
    );

    if (res.ok) {
      const j = await res.json();
      const content = j.choices?.[0]?.message?.content;

      if (content) {
        console.log(
          'Successfully answered using local Ollama (llama3.2).'
        );

        return content;
      }
    }

  } catch (ollamaErr) {
    console.warn(
      'Local Ollama fallback unavailable or model not found. Trying cloud free fallback...',
      ollamaErr.message
    );
  }

  // Cloud free-model fallback.
  // Requires a valid OpenRouter API key.
  if (!isLlmEnabled()) {
    throw new Error(
      'No LLM API key configured and local Ollama is unavailable.'
    );
  }

  const freeModel = 'openrouter/free';

  const concisenessSystem = jsonMode
    ? system
    : `${system}\nCRITICAL: Be extremely concise. Keep output under 2 sentences or short bullet points. Avoid introductory/concluding prose.`;

  const body = {
    model: freeModel,
    messages: [
      { role: 'system', content: concisenessSystem },
      ...messages,
    ],
    max_tokens: 250,
    temperature: 0.1,
  };

  const res = await fetch(
    `${BASE_URL.replace(/\/$/, '')}/chat/completions`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${API_KEY}`,
        'HTTP-Referer': 'https://github.com/karthikj30/crimeintel-ai',
        'X-Title': 'CrimeScope AI (Fallback)',
      },
      body: JSON.stringify(body),
    }
  );

  if (!res.ok) {
    throw new Error(`Free model LLM HTTP ${res.status}`);
  }

  const j = await res.json();

  return j.choices?.[0]?.message?.content || '';
}

// Structured planning call: returns JSON.
async function planJson({ system, messages, maxTokens = 150 }) {
  const sys = `${system}

Respond with ONLY a single JSON object — no markdown, no prose — with EXACTLY these keys:
{"kind":"query|clarify|smalltalk","sql":"<a single read-only SELECT, or empty string>","explanation":"<one short sentence>","clarification":"<a question if the request is ambiguous, else empty>","followups":["<useful follow-up>","<useful follow-up>"],"chart":"none|bar|line|pie"}`;

  const response = await chat({
    system: sys,
    messages,
    jsonMode: true,
    maxTokens,
  });

  return JSON.parse(extractJson(response));
}

// Free-form answer generation (natural language, incl. Kannada).
async function answerText({ system, messages, maxTokens = 150 }) {
  return (
    await chat({
      system,
      messages,
      jsonMode: false,
      maxTokens,
    })
  ).trim();
}

module.exports = {
  isLlmEnabled,
  planJson,
  answerText,
  MODEL,
};
