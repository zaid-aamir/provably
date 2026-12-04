/**
 * In-memory stand-in for a KV namespace: used by Worker unit tests and by the local Node dev
 * server (scripts/dev-node.ts), where wrangler's KV simulator is not available.
 * Supports what the Worker uses: get / getWithMetadata (text, json, arrayBuffer, stream),
 * put (string, ArrayBuffer, typed array, stream) with metadata and expirationTtl, delete.
 */

type ValueType = 'text' | 'json' | 'arrayBuffer' | 'stream';

interface Entry {
  value: Uint8Array;
  metadata: unknown;
  expiresAt: number | null;
}

const enc = new TextEncoder();
const dec = new TextDecoder();

async function toBytes(value: unknown): Promise<Uint8Array> {
  if (typeof value === 'string') return enc.encode(value);
  if (value instanceof ArrayBuffer) return new Uint8Array(value.slice(0));
  if (ArrayBuffer.isView(value)) {
    return new Uint8Array(value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength));
  }
  if (value instanceof ReadableStream) {
    return new Uint8Array(await new Response(value).arrayBuffer());
  }
  throw new TypeError('MemoryKV: unsupported value type');
}

function typeOf(arg: unknown): ValueType {
  if (typeof arg === 'string') return arg as ValueType;
  if (arg && typeof arg === 'object' && 'type' in arg && typeof arg.type === 'string') return arg.type as ValueType;
  return 'text';
}

function convert(bytes: Uint8Array, type: ValueType): unknown {
  switch (type) {
    case 'json':
      return JSON.parse(dec.decode(bytes)) as unknown;
    case 'arrayBuffer':
      return bytes.slice().buffer;
    case 'stream': {
      // Several chunks, like the real thing, so stream consumers are exercised.
      const chunk = 64 * 1024;
      let offset = 0;
      return new ReadableStream<Uint8Array>({
        pull(controller) {
          if (offset >= bytes.length) {
            controller.close();
            return;
          }
          controller.enqueue(bytes.slice(offset, offset + chunk));
          offset += chunk;
        },
      });
    }
    default:
      return dec.decode(bytes);
  }
}

export class MemoryKV {
  private readonly store = new Map<string, Entry>();
  /** Number of put() calls (tests check "write only on miss"). */
  puts = 0;

  constructor(private readonly now: () => number = () => Date.now()) {}

  private live(key: string): Entry | null {
    const e = this.store.get(key);
    if (!e) return null;
    if (e.expiresAt !== null && e.expiresAt <= this.now()) {
      this.store.delete(key);
      return null;
    }
    return e;
  }

  async get(key: string, type?: unknown): Promise<unknown> {
    const e = this.live(key);
    return e ? convert(e.value, typeOf(type)) : null;
  }

  async getWithMetadata(key: string, type?: unknown): Promise<{ value: unknown; metadata: unknown }> {
    const e = this.live(key);
    return e ? { value: convert(e.value, typeOf(type)), metadata: e.metadata } : { value: null, metadata: null };
  }

  async put(
    key: string,
    value: unknown,
    options?: { expirationTtl?: number; expiration?: number; metadata?: unknown },
  ): Promise<void> {
    this.puts++;
    let expiresAt: number | null = null;
    if (options?.expirationTtl !== undefined) expiresAt = this.now() + options.expirationTtl * 1000;
    else if (options?.expiration !== undefined) expiresAt = options.expiration * 1000;
    this.store.set(key, { value: await toBytes(value), metadata: options?.metadata ?? null, expiresAt });
  }

  async delete(key: string): Promise<void> {
    this.store.delete(key);
  }

  /** Keys currently stored (expired ones dropped). */
  keys(): string[] {
    return [...this.store.keys()].filter((k) => this.live(k) !== null);
  }

  /** Raw stored entry (tests). */
  peek(key: string): { text: string; metadata: unknown; expiresAt: number | null } | null {
    const e = this.live(key);
    return e ? { text: dec.decode(e.value), metadata: e.metadata, expiresAt: e.expiresAt } : null;
  }

  asKV(): KVNamespace {
    return this as unknown as KVNamespace;
  }
}
