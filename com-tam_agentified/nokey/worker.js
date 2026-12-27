// Runs the WebLLM engine in a Web Worker, so the model never blocks the page.
// src/engine/loader.js starts this worker; WebLLM's handler answers the page's engine calls.
import { WebWorkerMLCEngineHandler } from "./vendor/web-llm.js";

const handler = new WebWorkerMLCEngineHandler();
self.onmessage = (message) => handler.onmessage(message);
