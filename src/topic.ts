import { createHash } from "crypto";

class StreamUtil {
  /**
   * Encrypts or decrypts data using a stream cipher based on the provided key.
   * The result is a hex-encoded string.
   *
   * @param data The data string to process.
   * @param key The key to use for the cipher.
   * @returns The processed data as a hex string.
   */
  static e(data: string, key: string): string {
    if (typeof data !== "string" || typeof key !== "string") {
      throw new TypeError("Data and key must be strings.");
    }
    if (key.length === 0) {
      throw new Error("Key cannot be empty");
    }

    // Note: The key stream length is determined by the number of characters in the
    // data string, not the number of bytes after UTF-8 encoding.
    const keyStream = StreamUtil.#generateKeyStream(key, data.length);
    const dataBytes = new TextEncoder().encode(data);
    const resultBytes: number[] = [];

    for (let i = 0; i < dataBytes.length; i++) {
      // XOR each byte of data with a byte from the key stream. The key stream
      // is repeated (using modulo) if it's shorter than the data bytes.
      const keyByte = keyStream[i % keyStream.length];
      resultBytes.push(dataBytes[i] ^ keyByte);
    }

    return StreamUtil.#bytesToHex(resultBytes);
  }

  /**
   * Converts an array of bytes (numbers) into a hexadecimal string representation.
   * @private
   * @param bytes The array of bytes to convert.
   * @returns The resulting hexadecimal string.
   */
  static #bytesToHex(bytes: number[]): string {
    return Buffer.from(bytes).toString("hex");
  }

  /**
   * Generates a pseudo-random key stream of a given length from a key string.
   * @private
   * @param key The key string to use as the seed for the generator.
   * @param length The desired length of the key stream.
   * @returns The generated key stream as an array of bytes.
   */
  static #generateKeyStream(key: string, length: number): number[] {
    const keyBytes = new TextEncoder().encode(key);
    let seed = 0;

    // Calculate a seed value from the key using a common string hashing algorithm.
    for (const byte of keyBytes) {
      // JavaScript's % operator behaves correctly here as the dividend is always positive.
      seed = (seed * 31 + byte) % 2_147_483_647;
    }

    const keyStream: number[] = [];
    let state = seed;

    // Generate the key stream using a Linear Congruential Generator (LCG).
    for (let i = 0; i < length; i++) {
      state = (state * 1_664_525 + 1_013_904_223) % 4_294_967_296;

      // The bitwise operations in JS operate on 32-bit signed integers.
      // Since `state` is always positive, `>>` (sign-propagating right shift)
      // has the same effect as an unsigned right shift.
      const byte = (state ^ (state >> 16)) & 0xff;
      keyStream.push(byte);
    }
    return keyStream;
  }
}

/**
 * A utility class for encoding strings using a SHA-256-based algorithm.
 *
 * The process involves:
 * 1. Hashing an input string using the SHA-256 algorithm.
 * 2. Truncating and rearranging the resulting 32-byte hash into 24 bytes.
 * 3. Applying a custom Base62-like encoding to the 24-byte result to
 * produce a 48-character string.
 */
class CodeUtil {
  /**
   * Encodes the input string. This is the main public method.
   * @param input The string to encode.
   * @returns The encoded 48-character string.
   */
  static e(input: string): string {
    // 1. Use Node.js crypto module to compute SHA-256 hash
    const hash = createHash("sha256");
    hash.update(input, "utf8");
    const hashBuffer = hash.digest();

    // 2. Convert the Buffer to Uint32Array
    const hashState = new Uint32Array(8);
    for (let i = 0; i < 8; i++) {
      // Read 4 bytes as big-endian uint32
      hashState[i] = hashBuffer.readUInt32BE(i * 4);
    }

    // 3. Produce the final hash bytes with a custom truncation and reordering
    const finalHashBytes = new Uint8Array(24);
    for (let i = 0; i < 24; i++) {
      const word = hashState[i % 8];
      const byteIndexInWord = Math.floor(i / 8);
      const shift = byteIndexInWord * 8;
      finalHashBytes[i] = (word >> shift) & 0xff;
    }

    // 4. Convert the resulting 24 bytes into the final string format.
    return this.#bytesToCustomEncoding(finalHashBytes);
  }

  /**
   * Converts the final hash bytes to a custom string encoding.
   * For each byte, it generates two characters and appends them to a string.
   * @private
   */
  static #bytesToCustomEncoding(bytes: Uint8Array): string {
    const charset =
      "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
    const buffer: string[] = [];

    for (const byte of bytes) {
      buffer.push(charset[byte % 62], charset[(byte * 31) % 62]);
    }

    return buffer.join("");
  }
}

/**
 * A utility class for hexadecimal conversions and data scrambling operations.
 */
class HexUtil {
  /**
   * Main function that scrambles and unscrambles content based on a MAC key.
   * @param content The input string to transform.
   * @param mac The string to use as a key for the transformation.
   * @returns The transformed string in hexadecimal format.
   */
  static textForRand(content: string, mac: string): string {
    if (!content || !mac) {
      return "";
    }

    const hexContent = this.strToHex(content);
    if (hexContent.length < 2) {
      return "";
    }

    // N is the core value, derived from the last byte of hexContent.
    const parsed = parseInt(hexContent.slice(-2), 16);
    const N = parsed % 5 || 1;

    let processedBytes = this._hexToBytes(hexContent);
    const macBytes = this._hexToBytes(this.strToHex(mac));

    // --- The Scramble/Permutation Phase ---
    // The combined effect of the initial scramble and the inlined loop
    // is to perform the same scramble operation N times (1 initial + N-1 in the loop).
    for (let i = 0; i < N; i++) {
      processedBytes = this.scramble(processedBytes, macBytes);
    }

    // --- The Unscramble Phase ---
    // The final loop unscrambles the result max(1, N) times.
    // const unscrambleCount = Math.max(1, N);
    // for (let i = 0; i < unscrambleCount; i++) {
    //   processedBytes = this.unscramble(processedBytes, macBytes);
    // }

    return this._bytesToHex(processedBytes);
  }

  /**
   * Converts a string into a hexadecimal string.
   * e.g., "Hi" -> "4869"
   * @param str The input string.
   * @returns The hexadecimal representation.
   */
  static strToHex(str: string): string {
    return Buffer.from(str, "utf8").toString("hex");
  }

  /**
   * Converts a byte array (like Uint8Array) into a hexadecimal string.
   * @param bytes The byte array.
   * @returns The hexadecimal representation.
   */
  static _bytesToHex(bytes: Uint8Array): string {
    return Buffer.from(bytes).toString("hex");
  }

  /**
   * Converts a hexadecimal string into a Uint8Array.
   * @param hex The hex string.
   * @returns The resulting byte array.
   */
  static _hexToBytes(hex: string): Uint8Array {
    return new Uint8Array(Buffer.from(hex, "hex"));
  }

  /**
   * Scrambles data using a key-derived permutation table.
   * @param data The data to scramble.
   * @param key The key to use for scrambling.
   * @returns The scrambled data.
   */
  static scramble(data: Uint8Array, key: Uint8Array): Uint8Array {
    if (data.length === 0) {
      return new Uint8Array();
    }
    const p = this._buildPermutation(key, data.length);
    // Reorders the data according to the permutation table.
    // result[i] = data[p[i]]
    const result = p.map((index) => data[index]);
    return new Uint8Array(result);
  }

  /**
   * Unscrambles data that was processed by the scramble function.
   * @param data The data to unscramble.
   * @param key The key used during scrambling.
   * @returns The original, unscrambled data.
   */
  static unscramble(data: Uint8Array, key: Uint8Array): Uint8Array {
    if (data.length === 0) {
      return new Uint8Array();
    }
    const p = this._buildPermutation(key, data.length);
    const result = new Uint8Array(data.length);
    // Reverses the permutation by placing data back in its original position.
    for (let i = 0; i < data.length; i++) {
      result[p[i]] = data[i];
    }
    return result;
  }

  /**
   * Creates a permutation array based on a key (similar to RC4 KSA).
   * @param key The key to seed the permutation.
   * @param size The size of the permutation array.
   * @returns The generated permutation array.
   */
  static _buildPermutation(key: Uint8Array, size: number): number[] {
    const p = Array.from({ length: size }, (_, i) => i);
    if (size <= 1) {
      return p;
    }

    let j = 0;
    const keyLen = key.length;
    for (let i = 0; i < size; i++) {
      j = (j + p[i] + key[i % keyLen]) % size;
      // Swap p[i] and p[j]
      const tmp = p[i];
      p[i] = p[j];
      p[j] = tmp;
    }
    return p;
  }
}

class CommonHelper {
  /**
   * @param salt The salt value as a string
   * @param mac The MAC value as a string
   * @param vid The VID value as a string
   * @returns The computed result string
   */
  static cq(salt: string, mac: string, vid: string): string {
    // Compare mac.length with 4
    const len = mac.length;
    if (len < 4) {
      // Call console.log() for printing
      console.log("ACC======mac is too short");
      return "";
    }

    // Main logic path

    // In JS, we use template literals (backticks ``) for string interpolation
    const var1 = `${vid}_${mac.slice(0, -4)}`;
    const sub2 = mac.slice(1, len - 2);
    const var2 = `${sub2}_${vid}`;

    // Print the combined debug string
    // console.log(
    //   `ACC======combineVid===${var1},${var2}=====content====${salt}`
    // );

    // Call HexUtil.textForRand(content, var1)
    const h1 = HexUtil.textForRand(salt, var1);

    const tempStr1 = `${vid}${mac}`;

    // Call StreamUtil.e(tempStr1, var2)
    const h2 = StreamUtil.e(tempStr1, var2);

    const tempStr2 = `${h1}${h2}`;

    // Call CodeUtil.e(tempStr2)
    const retVal = CodeUtil.e(tempStr2).slice(0, 24);

    // Print the final debug string
    // console.log(`ACC=======h1===${h1},h2==${h2},ret==${retVal}`);

    // Return the final result
    return retVal;
  }

  /**
   * What the salt pair says about a device's encrypted topic id.
   *
   * - `confirmed`: the device is on the id in `id`.
   * - `rotating`: a new id has been issued but the device still answers on the
   *   old one, which is what `id` holds.
   * - `pending`: an id exists that the device has not taken up. It is only ever
   *   written to a device over Bluetooth, so this state can last indefinitely.
   * - `unusable`: the pair carries no id at all.
   *
   * The last two have no `id`: the app addresses such a device by its
   * topic-encryption id instead, and so must we.
   */
  static resolveTopicId(
    saltPair: string,
    mac: string,
    vid: string,
  ): SaltTopicId {
    if (!saltPair || typeof saltPair !== "string") {
      return { kind: "unusable" };
    }

    // Deliberately not trimmed: the app splits on "," and compares and hashes
    // the parts as they come, so a padded salt is a different salt there too.
    const parts = saltPair.split(",");
    if (parts.length < 2) {
      return { kind: "unusable" };
    }
    const [current, issued] = parts;

    // "0" in the first slot is the app's "no id in use yet", whatever the
    // second slot holds. Hashing that literal is what produced a plausible but
    // meaningless topic id, and a device that never answers (#182).
    if (current === "0") {
      return { kind: "pending" };
    }
    // An empty half is not a salt. Hashing one produces an id as meaningless as
    // hashing "0" did, so a malformed pair falls back like an absent one.
    if (current === "" || issued === "" || issued === "0") {
      return { kind: "unusable" };
    }
    if (issued === current) {
      return withId({ kind: "confirmed" }, CommonHelper.cq(issued, mac, vid));
    }
    return withId({ kind: "rotating" }, CommonHelper.cq(current, mac, vid));
  }
}

/** How a device's encrypted topic id stands, per {@link CommonHelper.resolveTopicId}. */
export interface SaltTopicId {
  kind: "confirmed" | "rotating" | "pending" | "unusable";
  id?: string;
}

/**
 * `cq` answers with an empty string for a MAC too short to hash — a device the
 * cloud reported without one. An id of "" would subscribe to a topic with an
 * empty segment, so treat it as no id and let the caller fall back (#182).
 */
function withId(result: SaltTopicId, id: string): SaltTopicId {
  return id ? { ...result, id } : { kind: "unusable" };
}

export { StreamUtil, CodeUtil, HexUtil, CommonHelper };
