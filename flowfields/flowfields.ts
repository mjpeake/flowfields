import Draw, { DrawOptions, FlowController } from "./fields/draw";
import ContinuousDraw from "./fields/continuous";
import Config from "./fields/config";
import Examples from "./fields/examples";

function FlowField(id: string = "flowfield", config: Config, options: DrawOptions = {}): FlowController | undefined {
    // Append the application canvas to the document body
    let container = <HTMLCanvasElement>document.getElementById(id);
    if (!container) {
        console.error(`[FlowFields] Element with id "${id}" not found.`);
        return;
    }
    let canvas: HTMLCanvasElement;
    if (container instanceof HTMLCanvasElement) {
        canvas = container
    } else {
        canvas = loadCanvas(container);
    }
    console.log("[FlowFields] Using config", config)
    return options.continuous ? ContinuousDraw(canvas, config, options, options.continuous) : Draw(canvas, config, options);
}

function loadCanvas(div: HTMLElement): HTMLCanvasElement {
    const canvas = document.createElement('canvas')
    canvas.id = "flowfields-canvas";
    canvas.style.width = "100%";
    canvas.style.height = "100%";
    div.appendChild(canvas);
    return canvas;
}

export {
    FlowField,
    Config,
    Examples
};

export type { DrawOptions, FlowController };
