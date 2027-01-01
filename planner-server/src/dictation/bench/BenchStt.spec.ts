import * as path from "path";
import {
  ResolveModelFile,
  ValidateModelName,
  ValidateModelsBaseUrl,
} from "./BenchStt";

describe("BenchStt validation", () => {
  it("accepts plain ggml model names and rejects paths or junk", () => {
    expect(ValidateModelName("ggml-base")).toBe("ggml-base");
    expect(ValidateModelName("ggml-large-v3-turbo_q5_0")).toBe(
      "ggml-large-v3-turbo_q5_0",
    );
    for (const invalid of [
      "",
      "base",
      "ggml-",
      "ggml-base/../../secret",
      "../ggml-base",
      "ggml-base\n",
      "ggml-base;rm -rf /",
      "ggml-a b",
    ]) {
      expect(() => ValidateModelName(invalid)).toThrow(/Invalid model name/);
    }
  });

  it("resolves model files inside the models directory only", () => {
    const modelsDir = "/srv/models";
    expect(ResolveModelFile(modelsDir, "ggml-base")).toBe(
      path.join(modelsDir, "ggml-base.bin"),
    );
    expect(() =>
      ResolveModelFile(modelsDir, "../../etc/passwd"),
    ).toThrow(/Invalid model name/);
    expect(() =>
      ResolveModelFile(modelsDir, "ggml-base/../../escape"),
    ).toThrow(/Invalid model name/);
    expect(() =>
      ResolveModelFile(modelsDir, "ggml-base\\..\\escape"),
    ).toThrow(/Invalid model name/);
  });

  it("requires HTTPS or loopback HTTP for the model base URL", () => {
    expect(ValidateModelsBaseUrl("https://example.com/models/")).toBe(
      "https://example.com/models",
    );
    expect(ValidateModelsBaseUrl("http://localhost:8080/models")).toBe(
      "http://localhost:8080/models",
    );
    expect(ValidateModelsBaseUrl("http://127.0.0.1:9000")).toBe(
      "http://127.0.0.1:9000",
    );
    for (const invalid of [
      "",
      "not a url",
      "ftp://example.com/models",
      "file:///etc/passwd",
      "http://example.com/models",
      "http://192.168.1.10/models",
      "javascript:alert(1)",
    ]) {
      expect(() => ValidateModelsBaseUrl(invalid)).toThrow(
        /Invalid models base URL/,
      );
    }
  });
});
