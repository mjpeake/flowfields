import { vec2 } from 'gl-matrix';
import Config from './config';
import { GetCellSize, GetNoise, SetDirection } from './noise';

export interface FlowPath {
    points: number[];
    color: string;
}

function TraceFlow(config: Config, canvas: HTMLCanvasElement, frame: number, fieldOffset = 0, turns = 1): FlowPath {
    const canvasSize = Math.max(canvas.width, canvas.height);
    const cellSize = GetCellSize(canvas, config);
    const layer = frame * config.layerStep + fieldOffset;
    const flowStep = 1;

    let position = vec2.fromValues(randomBetween(0, canvas.width), randomBetween(0, canvas.height));
    let currNoise = GetNoise(config, position, cellSize, layer);
    let currDirection = vec2.create();
    SetDirection(currDirection, currNoise, turns);

    let length = 0;

    const color = determineColor(config, currNoise, frame);
    const points = [position[0], position[1]];
    while (length < canvasSize && isOnCanvas(position, canvas)) {
        vec2.scaleAndAdd(position, position, currDirection, flowStep);
        points.push(position[0], position[1]);
        currNoise = GetNoise(config, position, cellSize, layer);
        SetDirection(currDirection, currNoise, turns);
        length += flowStep;
    }
    return { points, color };
}

export function StrokeFlow(config: Config, ctx: CanvasRenderingContext2D, path: FlowPath, fraction = 1): void {
    const { points, color } = path;
    const count = points.length / 2 - 1;
    const progress = count * Math.max(0, Math.min(1, fraction));
    if (progress <= 0) return;
    const whole = Math.floor(progress);
    ctx.lineWidth = config.flowWidth;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = color;
    ctx.globalAlpha = config.flowIntensity;
    ctx.beginPath();
    ctx.moveTo(points[0], points[1]);
    for (let i = 1; i <= whole; i++) {
        ctx.lineTo(points[i * 2], points[i * 2 + 1]);
    }
    if (whole < count && progress > whole) {
        const part = progress - whole;
        const i = whole * 2;
        ctx.lineTo(points[i] + (points[i + 2] - points[i]) * part,
            points[i + 1] + (points[i + 3] - points[i + 1]) * part);
    } else {
        // Preserve the native complete path, including its duplicate endpoint.
        ctx.lineTo(points[whole * 2], points[whole * 2 + 1]);
    }
    ctx.stroke();
}

function isOnCanvas(position: vec2, canvas: HTMLCanvasElement): boolean {
    const canvasBuffer = 10;
    return position[0] >= 0 - canvasBuffer && position[0] <= canvas.width + canvasBuffer &&
        position[1] >= 0 - canvasBuffer && position[1] <= canvas.height + canvasBuffer;
}

function determineColor(config: Config, noise: number, frame: number): string {
    let color = config.color;
    if (!Array.isArray(color)) {
        return color
    }
    switch (config.colorDistribution) {
        case 'layered':
            return color[Math.floor(frame % color.length)];
        case 'noise':
            const normalizedNoise = (noise + 1) / 2; // Normalize noise to be between 0 and 1
            return color[Math.round(normalizedNoise * (color.length - 1))];
        default:
            // Random
            return color[Math.floor(randomBetween(0, color.length))];
    }
}

function randomBetween(min: number, max: number): number {
    return Math.random() * (max - min) + min;
}

export default TraceFlow;
