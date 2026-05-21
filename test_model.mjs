import { pipeline, env } from "@huggingface/transformers";

env.allowLocalModels = false;
env.backends.onnx.wasm.wasmPaths = "node_modules/@huggingface/transformers/dist/";

async function run() {
  console.log("Starting pipeline...");
  try {
    const generator = await pipeline("text-generation", "onnx-community/SmolLM2-360M-Instruct-ONNX", {
      dtype: "q4",
      device: "wasm",
      progress_callback: (data) => {
        console.log("Progress:", data);
      }
    });
    console.log("Pipeline loaded successfully.");
  } catch (err) {
    console.error("Error loading pipeline:", err);
  }
}

run();
