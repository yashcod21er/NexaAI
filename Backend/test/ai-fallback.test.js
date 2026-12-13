import { gemini } from "./helpers.js";
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { getOpenAIStreamResponse } from "../services/openaiService.js";

afterEach(() => gemini.reset());

test("a model that stays silent is given up on and the next one answers", { timeout: 5000 }, async () => {
  gemini.silentModels.add("gemini-3.6-flash");

  const stream = await getOpenAIStreamResponse([{ role: "user", content: "hello" }], {
    model: "gemini-3.6",
    startLimit: 50,
  });
  let reply = "";
  for await (const chunk of stream) reply += chunk.choices[0].delta.content;

  assert.equal(reply, "Hello there");
  assert.equal(gemini.requestedModels[0], "gemini-3.6-flash");
  assert.equal(gemini.requestedModels.length, 2);
});
