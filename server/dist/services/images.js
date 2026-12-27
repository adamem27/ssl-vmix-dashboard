/** Identify PNG/JPEG by magic bytes and read dimensions. Returns null for anything else. */
export function inspectImage(buf) {
    if (buf.length >= 24 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
        if (buf.toString('ascii', 12, 16) !== 'IHDR')
            return null;
        return { kind: 'png', mime: 'image/png', width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
    }
    if (buf.length >= 4 && buf[0] === 0xff && buf[1] === 0xd8) {
        let i = 2;
        while (i + 9 < buf.length) {
            if (buf[i] !== 0xff) {
                i++;
                continue;
            }
            const marker = buf[i + 1];
            if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
                i += 2;
                continue;
            }
            const len = buf.readUInt16BE(i + 2);
            // SOF0..SOF15 except DHT(C4), JPG(C8), DAC(CC)
            if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
                return { kind: 'jpeg', mime: 'image/jpeg', height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
            }
            i += 2 + len;
        }
        return { kind: 'jpeg', mime: 'image/jpeg', width: 0, height: 0 };
    }
    return null;
}
/** A picture that stops in the middle (a copy or an upload cut short): the header is there, so its size reads fine, but vMix shows nothing or half of it. */
export function isCutOff(buf) {
    const info = inspectImage(buf);
    if (!info)
        return false;
    if (!info.width || !info.height)
        return true;
    if (info.kind === 'jpeg')
        return false; // shown as far as it goes by every program
    let data = false;
    for (let i = 8; i + 12 <= buf.length;) {
        const type = buf.toString('latin1', i + 4, i + 8);
        if (type === 'IEND')
            return !data;
        if (type === 'IDAT')
            data = true;
        i += 12 + buf.readUInt32BE(i);
    }
    return true;
}
export function kindLabel(kinds) {
    return kinds.map((k) => k.toUpperCase()).join(' or ');
}
