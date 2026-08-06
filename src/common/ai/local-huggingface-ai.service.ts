import { execFileSync, spawn } from 'child_process';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as fs from 'fs';
import * as path from 'path';

export type LocalAiJsonPayload = Record<string, unknown>;

type LocalAiScope = 'GENERAL' | 'LETTER_FORM';
type LocalAiProvider = 'HUGGINGFACE_LOCAL' | 'OLLAMA' | 'NONE';

@Injectable()
export class LocalHuggingFaceAiService {
  constructor(private readonly configService: ConfigService) {}

  getProviderName(scope: LocalAiScope = 'GENERAL'): LocalAiProvider {
    return this.resolveEffectiveProvider(scope);
  }

  isConfigured(scope: LocalAiScope = 'GENERAL') {
    return this.resolveEffectiveProvider(scope) !== 'NONE';
  }

  describeRuntime(scope: LocalAiScope = 'GENERAL') {
    const requestedProvider = this.getRequestedProvider(scope);
    const provider = this.resolveEffectiveProvider(scope);
    const ollamaBin = this.resolveOllamaBin(scope);

    if (requestedProvider === 'OLLAMA' || provider === 'OLLAMA') {
      return {
        requestedProvider,
        provider,
        modelId: this.getModelId(scope, 'OLLAMA'),
        baseUrl: this.getOllamaBaseUrl(scope),
        ollamaBin,
        modelAvailable: provider === 'OLLAMA',
        modelPath: null,
        scriptPath: null,
      };
    }

    const scriptPath = this.getScriptPath(scope);
    const modelPath = this.getModelPath(scope);
    return {
      requestedProvider,
      provider,
      modelId: this.getModelId(scope, 'HUGGINGFACE_LOCAL'),
      baseUrl: null,
      ollamaBin: null,
      modelAvailable: provider === 'HUGGINGFACE_LOCAL',
      modelPath,
      scriptPath: fs.existsSync(scriptPath) ? scriptPath : null,
    };
  }

  async invokeJson(
    params: {
      systemPrompt: string;
      userPrompt: string;
      maxNewTokens?: number;
      temperature?: number;
    },
    scope: LocalAiScope = 'GENERAL'
  ): Promise<LocalAiJsonPayload | null> {
    const provider = this.resolveEffectiveProvider(scope);
    if (provider === 'NONE') {
      return null;
    }

    if (provider === 'OLLAMA') {
      return this.invokeOllama(params, scope);
    }

    return this.invokeLocalHuggingFace(params, scope);
  }

  private resolveEffectiveProvider(scope: LocalAiScope): LocalAiProvider {
    const requested = this.getRequestedProvider(scope);
    if (requested === 'OLLAMA') {
      return this.isOllamaConfigured(scope) ? 'OLLAMA' : 'NONE';
    }
    if (requested === 'HUGGINGFACE_LOCAL') {
      return this.isHuggingFaceConfigured(scope) ? 'HUGGINGFACE_LOCAL' : 'NONE';
    }

    if (this.isOllamaConfigured(scope)) {
      return 'OLLAMA';
    }
    if (this.isHuggingFaceConfigured(scope)) {
      return 'HUGGINGFACE_LOCAL';
    }
    return 'NONE';
  }

  private getRequestedProvider(scope: LocalAiScope): LocalAiProvider {
    const value = String(
      scope === 'LETTER_FORM'
        ? this.configService.get<string>('LETTER_FORM_AI_PROVIDER') ||
            this.configService.get<string>('AI_PROVIDER') ||
            ''
        : this.configService.get<string>('AI_PROVIDER') ||
            this.configService.get<string>('LETTER_FORM_AI_PROVIDER') ||
            ''
    )
      .trim()
      .toUpperCase();

    if (value === 'HUGGINGFACE_LOCAL' || value === 'LOCAL_HF' || value === 'LOCAL') {
      return 'HUGGINGFACE_LOCAL';
    }
    if (value === 'OLLAMA') {
      return 'OLLAMA';
    }
    return 'NONE';
  }

  private isHuggingFaceConfigured(scope: LocalAiScope) {
    const scriptPath = this.getScriptPath(scope);
    if (!fs.existsSync(scriptPath)) {
      return false;
    }

    const modelPath = this.getModelPath(scope);
    return this.isDownloadedModel(modelPath);
  }

  private isOllamaConfigured(scope: LocalAiScope) {
    const ollamaBin = this.resolveOllamaBin(scope);
    const modelId = this.getModelId(scope, 'OLLAMA');
    if (!ollamaBin || !modelId) {
      return false;
    }

    try {
      execFileSync(ollamaBin, ['show', modelId], {
        encoding: 'utf-8',
        stdio: 'pipe',
        timeout: 5000,
      });
      return true;
    } catch {
      return false;
    }
  }

  private async invokeOllama(
    params: {
      systemPrompt: string;
      userPrompt: string;
      maxNewTokens?: number;
      temperature?: number;
    },
    scope: LocalAiScope
  ): Promise<LocalAiJsonPayload | null> {
    const modelId = this.getModelId(scope, 'OLLAMA');
    const baseUrl = this.getOllamaBaseUrl(scope);
    const maxNewTokens = Number.isFinite(params.maxNewTokens)
      ? Math.max(128, Number(params.maxNewTokens))
      : 768;
    const temperature = Number.isFinite(params.temperature)
      ? Math.max(0, Number(params.temperature))
      : 0.1;
    const timeoutMsRaw = Number(
      scope === 'LETTER_FORM'
        ? this.configService.get<string>('LETTER_FORM_AI_TIMEOUT_MS') ||
            this.configService.get<string>('AI_TIMEOUT_MS') ||
            '120000'
        : this.configService.get<string>('AI_TIMEOUT_MS') ||
            this.configService.get<string>('LETTER_FORM_AI_TIMEOUT_MS') ||
            '120000'
    );
    const timeoutMs = Number.isFinite(timeoutMsRaw) ? timeoutMsRaw : 120000;

    try {
      const response = await this.fetchWithTimeout(
        `${baseUrl}/api/chat`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: modelId,
            stream: false,
            format: 'json',
            messages: [
              { role: 'system', content: params.systemPrompt },
              { role: 'user', content: params.userPrompt },
            ],
            options: {
              num_predict: maxNewTokens,
              temperature,
            },
          }),
        },
        timeoutMs
      );

      if (!response.ok) {
        return null;
      }

      const payload = (await response.json().catch(() => null)) as {
        message?: { content?: unknown };
      } | null;

      return this.parseJsonObject(payload?.message?.content);
    } catch {
      return null;
    }
  }

  private async invokeLocalHuggingFace(
    params: {
      systemPrompt: string;
      userPrompt: string;
      maxNewTokens?: number;
      temperature?: number;
    },
    scope: LocalAiScope
  ): Promise<LocalAiJsonPayload | null> {
    const scriptPath = this.getScriptPath(scope);
    const modelId = this.getModelId(scope, 'HUGGINGFACE_LOCAL');
    const modelPath = this.getModelPath(scope);
    const pythonBin = this.getPythonBin(scope);
    const maxNewTokens = Number.isFinite(params.maxNewTokens)
      ? Math.max(128, Number(params.maxNewTokens))
      : 768;
    const temperature = Number.isFinite(params.temperature)
      ? Math.max(0, Number(params.temperature))
      : 0.1;

    try {
      const maxBufferBytes =
        Math.max(
          1_048_576,
          Number(this.configService.get<string>('AI_MAX_BUFFER_BYTES') || 16 * 1024 * 1024)
        ) || 16 * 1024 * 1024;
      const stdout = await this.runBoundedProcess(
        pythonBin,
        [
          scriptPath,
          '--model-id',
          modelId,
          ...(modelPath ? ['--model-path', modelPath] : []),
          '--max-new-tokens',
          String(maxNewTokens),
          '--temperature',
          String(temperature),
        ],
        JSON.stringify({
          systemPrompt: params.systemPrompt,
          userPrompt: params.userPrompt,
        }),
        {
          maxBufferBytes,
          timeoutMs: this.getTimeoutMs(scope),
        }
      );

      return this.parseJsonObject(stdout);
    } catch {
      return null;
    }
  }

  private runBoundedProcess(
    command: string,
    args: string[],
    input: string,
    options: { maxBufferBytes: number; timeoutMs: number }
  ) {
    return new Promise<string>((resolve, reject) => {
      const child = spawn(command, args, {
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
      });
      const stdoutChunks: Buffer[] = [];
      const stderrChunks: Buffer[] = [];
      let stdoutBytes = 0;
      let stderrBytes = 0;
      let settled = false;

      const fail = (error: Error) => {
        if (settled) {
          return;
        }
        settled = true;
        clearTimeout(timeout);
        child.kill('SIGKILL');
        reject(error);
      };

      const appendChunk = (
        chunk: Buffer | string,
        target: Buffer[],
        bytes: 'stdout' | 'stderr'
      ) => {
        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        if (bytes === 'stdout') {
          stdoutBytes += buffer.length;
          if (stdoutBytes > options.maxBufferBytes) {
            fail(new Error('AI process stdout exceeded configured buffer limit'));
            return;
          }
        } else {
          stderrBytes += buffer.length;
          if (stderrBytes > options.maxBufferBytes) {
            fail(new Error('AI process stderr exceeded configured buffer limit'));
            return;
          }
        }
        target.push(buffer);
      };

      const timeout = setTimeout(() => fail(new Error('AI process timed out')), options.timeoutMs);
      child.on('error', fail);
      child.stdout.on('data', chunk => appendChunk(chunk, stdoutChunks, 'stdout'));
      child.stderr.on('data', chunk => appendChunk(chunk, stderrChunks, 'stderr'));
      child.on('close', code => {
        if (settled) {
          return;
        }
        settled = true;
        clearTimeout(timeout);
        if (code !== 0) {
          const stderr = Buffer.concat(stderrChunks).toString('utf-8').trim();
          reject(new Error(stderr || `AI process exited with code ${code ?? 'unknown'}`));
          return;
        }
        resolve(Buffer.concat(stdoutChunks).toString('utf-8'));
      });

      child.stdin.on('error', fail);
      child.stdin.end(input);
    });
  }

  private getScriptPath(scope: LocalAiScope) {
    const configured = String(
      scope === 'LETTER_FORM'
        ? this.configService.get<string>('LETTER_FORM_AI_SCRIPT_PATH') ||
            this.configService.get<string>('AI_SCRIPT_PATH') ||
            ''
        : this.configService.get<string>('AI_SCRIPT_PATH') ||
            this.configService.get<string>('LETTER_FORM_AI_SCRIPT_PATH') ||
            ''
    ).trim();

    if (configured) {
      return path.resolve(process.cwd(), configured);
    }

    return path.resolve(process.cwd(), 'scripts', 'hf_document_generation.py');
  }

  private getPythonBin(scope: LocalAiScope) {
    return (
      String(
        scope === 'LETTER_FORM'
          ? this.configService.get<string>('LETTER_FORM_AI_PYTHON_BIN') ||
              this.configService.get<string>('AI_PYTHON_BIN') ||
              'python'
          : this.configService.get<string>('AI_PYTHON_BIN') ||
              this.configService.get<string>('LETTER_FORM_AI_PYTHON_BIN') ||
              'python'
      ).trim() || 'python'
    );
  }

  private getTimeoutMs(scope: LocalAiScope) {
    const raw = Number(
      scope === 'LETTER_FORM'
        ? this.configService.get<string>('LETTER_FORM_AI_TIMEOUT_MS') ||
            this.configService.get<string>('AI_TIMEOUT_MS') ||
            '120000'
        : this.configService.get<string>('AI_TIMEOUT_MS') ||
            this.configService.get<string>('LETTER_FORM_AI_TIMEOUT_MS') ||
            '120000'
    );
    return Number.isFinite(raw) && raw > 0 ? raw : 120000;
  }

  private getConfiguredOllamaBin(scope: LocalAiScope) {
    return (
      String(
        scope === 'LETTER_FORM'
          ? this.configService.get<string>('LETTER_FORM_AI_OLLAMA_BIN') ||
              this.configService.get<string>('AI_OLLAMA_BIN') ||
              'ollama'
          : this.configService.get<string>('AI_OLLAMA_BIN') ||
              this.configService.get<string>('LETTER_FORM_AI_OLLAMA_BIN') ||
              'ollama'
      ).trim() || 'ollama'
    );
  }

  private resolveOllamaBin(scope: LocalAiScope) {
    const configured = this.getConfiguredOllamaBin(scope);
    const candidates = [configured, ...this.getDefaultOllamaBinCandidates()].filter(
      (value, index, array) => Boolean(value) && array.indexOf(value) === index
    );

    for (const candidate of candidates) {
      if (this.canExecuteBinary(candidate)) {
        return candidate;
      }
    }

    return configured;
  }

  private getModelId(scope: LocalAiScope, provider: LocalAiProvider) {
    const configured = String(
      scope === 'LETTER_FORM'
        ? this.configService.get<string>('LETTER_FORM_AI_MODEL_ID') ||
            this.configService.get<string>('AI_MODEL') ||
            ''
        : this.configService.get<string>('AI_MODEL') ||
            this.configService.get<string>('LETTER_FORM_AI_MODEL_ID') ||
            ''
    ).trim();

    if (configured) {
      return configured;
    }

    return provider === 'OLLAMA' ? 'llama3.1:8b' : 'meta-llama/Llama-3.1-8B-Instruct';
  }

  private getModelPath(scope: LocalAiScope) {
    const configured = String(
      scope === 'LETTER_FORM'
        ? this.configService.get<string>('LETTER_FORM_AI_MODEL_PATH') ||
            this.configService.get<string>('AI_MODEL_PATH') ||
            ''
        : this.configService.get<string>('AI_MODEL_PATH') ||
            this.configService.get<string>('LETTER_FORM_AI_MODEL_PATH') ||
            ''
    ).trim();

    if (configured) {
      return path.resolve(process.cwd(), configured);
    }

    return path.resolve(process.cwd(), 'models', 'meta-llama--Llama-3.1-8B-Instruct');
  }

  private getOllamaBaseUrl(scope: LocalAiScope) {
    const configuredBaseUrl = String(
      scope === 'LETTER_FORM'
        ? this.configService.get<string>('LETTER_FORM_AI_BASE_URL') ||
            this.configService.get<string>('AI_BASE_URL') ||
            ''
        : this.configService.get<string>('AI_BASE_URL') ||
            this.configService.get<string>('LETTER_FORM_AI_BASE_URL') ||
            ''
    ).trim();

    if (!configuredBaseUrl) {
      throw new Error('AI_BASE_URL or LETTER_FORM_AI_BASE_URL must be configured for Ollama');
    }

    return configuredBaseUrl.replace(/\/$/, '');
  }

  private getDefaultOllamaBinCandidates() {
    const candidates = ['ollama'];
    const localAppData = process.env.LOCALAPPDATA;
    const programFiles = process.env.ProgramFiles;
    const programFilesX86 = process.env['ProgramFiles(x86)'];

    if (localAppData) {
      candidates.push(path.join(localAppData, 'Programs', 'Ollama', 'ollama.exe'));
    }
    if (programFiles) {
      candidates.push(path.join(programFiles, 'Ollama', 'ollama.exe'));
    }
    if (programFilesX86) {
      candidates.push(path.join(programFilesX86, 'Ollama', 'ollama.exe'));
    }

    return candidates;
  }

  private canExecuteBinary(bin: string) {
    try {
      execFileSync(bin, ['--version'], {
        encoding: 'utf-8',
        stdio: 'pipe',
        timeout: 5000,
      });
      return true;
    } catch {
      return false;
    }
  }

  private isDownloadedModel(modelPath: string) {
    if (!modelPath || !fs.existsSync(modelPath)) {
      return false;
    }

    const requiredArtifacts = ['config.json', 'tokenizer.json', 'tokenizer_config.json'];
    const hasWeights = ['model.safetensors', 'pytorch_model.bin'].some(artifact =>
      fs.existsSync(path.join(modelPath, artifact))
    );

    return (
      requiredArtifacts.every(artifact => fs.existsSync(path.join(modelPath, artifact))) &&
      hasWeights
    );
  }

  private parseJsonObject(value: unknown): LocalAiJsonPayload | null {
    if (!value) {
      return null;
    }

    if (typeof value === 'object' && !Array.isArray(value)) {
      return value as LocalAiJsonPayload;
    }

    if (typeof value !== 'string') {
      return null;
    }

    const trimmed = value.trim();
    if (!trimmed) {
      return null;
    }

    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as LocalAiJsonPayload;
      }
    } catch {
      const match = trimmed.match(/\{[\s\S]*\}/);
      if (!match) {
        return null;
      }

      try {
        const parsed = JSON.parse(match[0]);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          return parsed as LocalAiJsonPayload;
        }
      } catch {
        return null;
      }
    }

    return null;
  }

  private async fetchWithTimeout(url: string, init: RequestInit, timeoutMs: number) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      return await fetch(url, { ...init, signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }
  }
}
