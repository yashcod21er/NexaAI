// The waiting line for the AI. Each Gemini model allows a number of requests per minute, so when
// many people write at once, the ones it refuses wait here and go first once a model is free again.

const SECOND = 1000;
const DEFAULT_PAUSE = 15 * SECOND; // After a refusal that does not say when to come back
const BUSY_PAUSE = 5 * SECOND;
const DAILY_PAUSE = 10 * 60 * SECOND; // The limit per day: longer than anyone waits in line
const MAX_BUSY = 3; // A model that keeps answering "busy" is given up on for that request

const errorDetails = (error) => (Array.isArray(error?.error?.details) ? error.error.details : []);

// How long to leave a model alone after this error, or 0 if waiting does not help
export const pauseAfter = (error) => {
  if (error?.status === 503) return BUSY_PAUSE;
  if (error?.status !== 429) return 0;
  // Asked first: the delay Google names next to a daily limit does not free it
  const limits = errorDetails(error).flatMap((d) => (Array.isArray(d?.violations) ? d.violations : []));
  if (limits.some((v) => /PerDay/i.test(`${v?.quotaId} ${v?.quotaMetric}`))) return DAILY_PAUSE;

  const named = errorDetails(error).find((d) => d?.retryDelay)?.retryDelay ?? error.message?.match(/retry in ([\d.]+)s/i)?.[1];
  const seconds = parseFloat(named);
  if (!Number.isFinite(seconds)) return DEFAULT_PAUSE;
  return Math.min(Math.max(seconds, 1), 60) * SECOND + SECOND / 2;
};

// `maxStarting` requests wait for a model's first word at once. One that is being answered
// no longer counts, so long replies hold nobody up.
export const createQueue = ({
  maxStarting = 10,
  maxWaiting = 200,
  maxWait = 180 * SECOND,
  announceEvery = SECOND,
  keepAliveEvery = 15 * SECOND,
  pauseFor = pauseAfter,
} = {}) => {
  const pausedUntil = new Map(); // model -> time
  const waiting = []; // in order of arrival
  let starting = 0;
  let arrivals = 0;
  let wakeTimer = null;
  let announceTimer = null;

  const freeAt = (model) => pausedUntil.get(model) ?? 0;
  const nextFreeAt = (entry) => Math.min(...[...entry.models].map(freeAt));

  const announce = () => {
    const now = Date.now();
    waiting.forEach((entry, index) => {
      const place = index + 1;
      // Repeated now and then, so nothing in between takes the connection for a dead one
      if (entry.place === place && now - entry.announcedAt < keepAliveEvery) return;
      entry.place = place;
      entry.announcedAt = now;
      entry.onWait?.(place);
    });
  };

  const settle = (entry, finish) => {
    const index = waiting.indexOf(entry);
    if (index !== -1) waiting.splice(index, 1);
    entry.signal?.removeEventListener("abort", entry.onAbort);
    finish();
  };

  const enqueue = (entry) => {
    const index = waiting.findIndex((other) => other.number > entry.number);
    waiting.splice(index === -1 ? waiting.length : index, 0, entry);
  };

  const start = async (entry) => {
    starting += 1;
    try {
      for (const model of [...entry.models]) {
        if (freeAt(model) > Date.now()) continue;
        try {
          const result = await entry.attempt(model);
          if (entry.place) entry.onWait?.(0); // Only now: a refused one keeps its place
          settle(entry, () => entry.resolve(result));
          return;
        } catch (error) {
          if (entry.signal?.aborted) {
            settle(entry, () => entry.reject(error));
            return;
          }
          const pause = pauseFor(error);
          console.warn(`Model ${model} failed (${error.message}), ${pause ? `pausing it for ${Math.round(pause / SECOND)} s` : "trying the next one"}...`);
          if (pause) {
            pausedUntil.set(model, Math.max(freeAt(model), Date.now() + pause));
            entry.limitError = error;
            if (error.status === 503 && (entry.busy += 1) >= MAX_BUSY) entry.models.delete(model);
          } else {
            entry.lastError = error;
            entry.models.delete(model);
          }
        }
      }
      if (entry.models.size === 0) settle(entry, () => entry.reject(entry.limitError ?? entry.lastError));
      else enqueue(entry);
    } finally {
      starting -= 1;
      pump();
    }
  };

  function pump() {
    clearTimeout(wakeTimer);
    const now = Date.now();
    for (const entry of [...waiting]) {
      // Nobody is kept in line for a model that will not be free in time
      if (entry.deadline <= now || nextFreeAt(entry) > entry.deadline) {
        const error = entry.limitError ?? entry.lastError ?? Object.assign(new Error("The AI limit is used up"), { status: 429 });
        settle(entry, () => entry.reject(error));
      } else if (starting < maxStarting && nextFreeAt(entry) <= now) {
        waiting.splice(waiting.indexOf(entry), 1);
        start(entry);
      }
    }

    if (waiting.length === 0) {
      clearInterval(announceTimer);
      announceTimer = null;
      return;
    }
    announceTimer ??= setInterval(announce, announceEvery);
    const times = waiting.flatMap((entry) => [entry.deadline, nextFreeAt(entry)]).filter((time) => time > now);
    wakeTimer = setTimeout(pump, Math.min(...times) - now + 1);
  }

  // Calls attempt(model) until one model answers. Resolves with its result; rejects when every
  // model failed for good, when the wait is too long, or when `signal` aborts.
  // onWait(place) tells the place in line, from 1, and 0 once a model answers.
  const run = (models, attempt, { signal, onWait } = {}) =>
    new Promise((resolve, reject) => {
      if (signal?.aborted) return reject(signal.reason);
      if (waiting.length >= maxWaiting) {
        return reject(Object.assign(new Error("The waiting line is full"), { status: 503 }));
      }
      const entry = {
        number: (arrivals += 1),
        models: new Set(models),
        attempt,
        signal,
        onWait,
        resolve,
        reject,
        deadline: Date.now() + maxWait,
        busy: 0,
        place: 0,
        announcedAt: 0,
      };
      // While a model is being asked, the attempt itself ends on the signal
      entry.onAbort = () => {
        if (!waiting.includes(entry)) return;
        settle(entry, () => reject(signal.reason));
        pump();
      };
      signal?.addEventListener("abort", entry.onAbort);
      waiting.push(entry);
      pump();
    });

  return { run };
};
