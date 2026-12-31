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
    const segments = source.flatMap((sourceStart, i) => source.slice(i).map((sourceEnd, j) => {
        const direction = sourceEnd.map((value, channel) => value - sourceStart[channel]);
        const inverseLengthSquared = 1 / (direction[0] ** 2 + direction[1] ** 2 + direction[2] ** 2 || 1);
        const destinationStart = destination[i], destinationEnd = destination[i + j];
        const destinationDirection = destinationEnd.map((value, channel) => value - destinationStart[channel]);
        return { sourceStart, direction, inverseLengthSquared, destinationStart, destinationDirection };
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
            let nearestDistance = Infinity, selected = segments[0], mixture = 0;
            for (const segment of segments) {
                const x = r - segment.sourceStart[0], y = g - segment.sourceStart[1], z = b - segment.sourceStart[2];
                const t = Math.max(0, Math.min(1, (x * segment.direction[0] + y * segment.direction[1] + z * segment.direction[2]) * segment.inverseLengthSquared));
                const dx = x - t * segment.direction[0], dy = y - t * segment.direction[1], dz = z - t * segment.direction[2];
                const distance = dx * dx + dy * dy + dz * dz;
                if (distance < nearestDistance) { nearestDistance = distance; selected = segment; mixture = t; }
                if (!nearestDistance) break;
            }
            mapped = (Math.round(selected.destinationStart[0] + selected.destinationDirection[0] * mixture) << 16) |
                (Math.round(selected.destinationStart[1] + selected.destinationDirection[1] * mixture) << 8) |
                Math.round(selected.destinationStart[2] + selected.destinationDirection[2] * mixture);
            if (memo.size < 65536) memo.set(key, mapped);
        }
        pixels[i] = mapped >> 16;
        pixels[i + 1] = (mapped >> 8) & 255;
        pixels[i + 2] = mapped & 255;
    }
    ctx.putImageData(image, 0, 0);
    return true;
}
