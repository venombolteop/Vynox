import { execFile } from 'node:child_process';
import { constants } from 'node:fs';
import { mkdtemp, open, rm, type FileHandle } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { openDecoder, type DecodeInput } from '../media/ffmpeg-stream.js';

const exec = promisify(execFile);
type Reader = ReturnType<typeof openDecoder>;

async function makePipe() {
  if (process.platform !== 'linux') throw new Error('Streaming camera requires a Linux capture host.');
  const dir = await mkdtemp('/tmp/vm-camera-');
  const path = join(dir, 'capture');
  let bootstrap: FileHandle | undefined, fifo: FileHandle | undefined;
  try {
    await exec('/usr/bin/mkfifo', ['-m', '600', '--', path], { env: { PATH: '/usr/bin:/bin' }, timeout: 2000 });
    bootstrap = await open(path, constants.O_RDWR | constants.O_NONBLOCK | constants.O_NOFOLLOW);
    if (!(await bootstrap.stat()).isFIFO()) throw new Error('Camera capture endpoint is not a FIFO.');
    // Open a blocking, write-only producer while the bootstrap reader exists.
    // Once the bootstrap closes, detaching native cat breaks any blocked write.
    fifo = await open(path, constants.O_WRONLY | constants.O_NOFOLLOW);
    await rm(dir, { recursive: true, force: true });
    await bootstrap.close();
    return fifo;
  } catch (error) {
    await bootstrap?.close().catch(() => {});
    await fifo?.close().catch(() => {});
    await rm(dir, { recursive: true, force: true }).catch(() => {});
    throw error;
  }
}

/**
 * NTgCalls reads camera bytes at native speed. Its Shell reader runs only a
 * fixed cat command over our unlinked FIFO. FFmpeg itself is spawned with an
 * argv array, and its output never goes through a shell or onto disk.
 */
export class CameraPipe {
  private stopped = false;
  private run?: Promise<void>;
  readonly input: string;
  private constructor(private readonly fifo: FileHandle, private readonly decoder: Reader, private readonly first: Buffer) {
    // process.pid and the file descriptor are both integers from Node itself.
    this.input = 'cat -- /proc/' + process.pid + '/fd/' + fifo.fd;
  }

  static async open(source: DecodeInput) {
    const fifo = await makePipe();
    let decoder;
    try {
      decoder = openDecoder(source, 'video');
      const first = await decoder.read(16_384, 4000);
      if (!first.length) throw new Error('FFmpeg returned no video frames.');
      return new CameraPipe(fifo, decoder, first);
    } catch (error) {
      await decoder?.close();
      await fifo.close().catch(() => {});
      throw error;
    }
  }

  start(onError: (error: unknown) => void) {
    this.run = (async () => {
      let chunk = this.first;
      let wroteData = false;
      const readyDeadline = performance.now() + 700;
      while (!this.stopped && chunk.length) {
        let offset = 0;
        while (!this.stopped && offset < chunk.length) {
          try {
            const wrote = await this.fifo.write(chunk, offset, chunk.length - offset, null);
            if (!wrote.bytesWritten) throw new Error('Camera FIFO stopped accepting data.');
            offset += wrote.bytesWritten;
            wroteData = true;
          } catch (error) {
            if (this.stopped) return;
            // Native cat may be scheduled just after source installation.
            if ((error as NodeJS.ErrnoException).code !== 'EPIPE' || wroteData || performance.now() > readyDeadline) throw error;
            await delay(5);
          }
        }
        if (!this.stopped) chunk = await this.decoder.read(65_536);
      }
    })().catch(error => { if (!this.stopped) onError(error); });
  }

  stopProducer() {
    this.stopped = true;
    this.decoder.stop();
  }
  /** The native reader must be detached before dropping the final writer. */
  async close() {
    this.stopProducer();
    await this.run;
    await this.decoder.close();
    await this.fifo.close().catch(() => {});
  }
}
