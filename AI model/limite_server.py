import json
import re
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import torch
from transformers import AutoModelForCausalLM, AutoTokenizer

MODEL_ID = "paradigma-inc/limite-1b-violetto"
HOST = "127.0.0.1"
PORT = 8000

print(f"Loading {MODEL_ID} on {torch.cuda.get_device_name(0) if torch.cuda.is_available() else 'cpu'}...")
tokenizer = AutoTokenizer.from_pretrained(MODEL_ID, trust_remote_code=True)
model = AutoModelForCausalLM.from_pretrained(
    MODEL_ID,
    trust_remote_code=True,
    dtype=torch.bfloat16,
    attn_implementation="eager",
).to("cuda" if torch.cuda.is_available() else "cpu")
model.eval()
print(f"Model ready on http://{HOST}:{PORT}")


def generate_response(messages, max_tokens=4096, temperature=0.6, top_p=0.95):
    # Limite Violetto enforces a fixed canonical system prompt in its chat template.
    filtered_messages = [m for m in messages if m.get("role") != "system"]
    inputs = tokenizer.apply_chat_template(
        filtered_messages,
        add_generation_prompt=True,
        return_tensors="pt",
        return_dict=True,
    ).to(model.device)

    with torch.no_grad():
        outputs = model.generate(
            **inputs,
            max_new_tokens=max_tokens,
            do_sample=temperature > 0,
            temperature=max(temperature, 1e-5),
            top_p=top_p,
        )

    prompt_len = inputs["input_ids"].shape[-1]
    raw_text = tokenizer.decode(outputs[0][prompt_len:], skip_special_tokens=True)

    think_match = re.search(r"<think>(.*?)</think>\s*", raw_text, re.DOTALL)
    reasoning_content = think_match.group(1).strip() if think_match else ""
    content = raw_text[think_match.end():].strip() if think_match else raw_text.strip()
    return content, reasoning_content


class LimiteHandler(BaseHTTPRequestHandler):
    def _send_json(self, status_code, payload):
        body = json.dumps(payload).encode("utf-8")
        self.send_response(status_code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path == "/health":
            self._send_json(200, {"status": "ok", "model": MODEL_ID})
            return
        self._send_json(404, {"error": "Not found"})

    def do_POST(self):
        if self.path != "/v1/chat/completions":
            self._send_json(404, {"error": "Not found"})
            return

        length = int(self.headers.get("Content-Length", 0))
        try:
            data = json.loads(self.rfile.read(length).decode("utf-8"))
        except json.JSONDecodeError:
            self._send_json(400, {"error": "Invalid JSON"})
            return

        messages = data.get("messages", [])
        if not messages:
            self._send_json(400, {"error": "messages is required"})
            return

        content, reasoning = generate_response(
            messages=messages,
            max_tokens=int(data.get("max_tokens", 4096)),
            temperature=float(data.get("temperature", 0.6)),
            top_p=float(data.get("top_p", 0.95)),
        )

        self._send_json(
            200,
            {
                "id": "limite-local",
                "object": "chat.completion",
                "model": MODEL_ID,
                "choices": [
                    {
                        "index": 0,
                        "message": {
                            "role": "assistant",
                            "content": content,
                            "reasoning_content": reasoning,
                        },
                        "finish_reason": "stop",
                    }
                ],
            },
        )


if __name__ == "__main__":
    server = ThreadingHTTPServer((HOST, PORT), LimiteHandler)
    server.serve_forever()
