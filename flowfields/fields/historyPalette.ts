// Retint an existing transparent flow history without moving or redrawing its
// particles. Shared authored inks stay intact; unrelated palettes transfer
// historical colour mixtures to the closest pair of authored destination inks.
// In all cases the accumulated alpha mask, and therefore the trails, survive.
type RGB = [number, number, number];
const parse = (value: string): RGB | undefined => {
    if (!/^#[0-9a-f]{6}$/i.test(value)) return;
    return [parseInt(value.slice(1, 3), 16), parseInt(value.slice(3, 5), 16), parseInt(value.slice(5, 7), 16)];
};

export function retintHistory(ctx: CanvasRenderingContext2D, previous: string[], next: string[], background: string): boolean {
    if (!previous.length || !next.length || ![...previous, ...next, background].every(parse)) return false;
    const old = previous.map(color => color.toUpperCase());
    const fresh = next.map(color => color.toUpperCase());
    const backdrop = background.toUpperCase();
    // On a same-family theme swap every previous ink is still an authored
    // foreground stop or has become the new background. No pixels need work.
    if (old.every(color => fresh.includes(color) || color === backdrop)) return true;
    if (fresh.length === 1) {
        ctx.globalAlpha = 1;
        ctx.globalCompositeOperation = "source-in";
        ctx.fillStyle = fresh[0];
        ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
        ctx.globalCompositeOperation = "source-over";
        return true;
    }

    // We cannot recover original per-stroke ordering from composited RGB.
    // Preserve the actual opacity/geometry, approximating each historical
    // mixture by the nearest segment between original authored stops. Map
    // its relative mixture to new stops; subsequent strokes are native exact
    // colours and replace this transitional history naturally.
    const source = old.map(color => parse(color)!);
    const destination = old.map((color, i) => parse(
        fresh.includes(color) || color === backdrop ? color :
        fresh[Math.round(i * (fresh.length - 1) / Math.max(1, old.length - 1))]
    )!);
    const segments = source.flatMap((a, i) => source.slice(i).map((b, j) => {
        const d = b.map((value, k) => value - a[k]);
        const inv = 1 / (d[0] ** 2 + d[1] ** 2 + d[2] ** 2 || 1);
        const x = destination[i], y = destination[i + j];
        return { a, d, inv, x, delta: y.map((value, k) => value - x[k]) };
    }));
    const image = ctx.getImageData(0, 0, ctx.canvas.width, ctx.canvas.height);
    const pixels = image.data;
    // Many trail pixels share RGB values after transparent compositing. Cache
    // exact colour transfers, not quantised colours, in a bounded table.
    const memo = new Map<number, number>();
    for (let i = 0; i < pixels.length; i += 4) {
        if (!pixels[i + 3]) continue;
        const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2];
        const key = (r << 16) | (g << 8) | b;
        let mapped = memo.get(key);
        if (mapped === undefined) {
            let best = Infinity, selected = segments[0], mix = 0;
            for (const segment of segments) {
                const x = r - segment.a[0], y = g - segment.a[1], z = b - segment.a[2];
                const t = Math.max(0, Math.min(1, (x * segment.d[0] + y * segment.d[1] + z * segment.d[2]) * segment.inv));
                const dx = x - t * segment.d[0], dy = y - t * segment.d[1], dz = z - t * segment.d[2];
                const distance = dx * dx + dy * dy + dz * dz;
                if (distance < best) { best = distance; selected = segment; mix = t; }
                if (!best) break;
            }
            mapped = (Math.round(selected.x[0] + selected.delta[0] * mix) << 16) |
                (Math.round(selected.x[1] + selected.delta[1] * mix) << 8) |
                Math.round(selected.x[2] + selected.delta[2] * mix);
            if (memo.size < 65536) memo.set(key, mapped);
        }
        pixels[i] = mapped >> 16;
        pixels[i + 1] = (mapped >> 8) & 255;
        pixels[i + 2] = mapped & 255;
    }
    ctx.putImageData(image, 0, 0);
    return true;
}
