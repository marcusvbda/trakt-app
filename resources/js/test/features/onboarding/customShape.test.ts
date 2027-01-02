import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import {
    browserCanvas,
    cutDrawing,
    hasBackground,
    inspect,
    maxBytes,
    openDrawing,
} from '@/features/onboarding/customShape';

const colors: Record<string, number[]> = {
    '.': [0, 0, 0, 0],
    // Left over around a cut-out.
    ',': [255, 0, 0, 6],
    g: [0, 160, 64, 255],
    w: [255, 255, 255, 255],
};

/** An image from rows of letters, one per pixel. */
const image = (...rows: string[]) =>
    ({
        width: rows[0].length,
        height: rows.length,
        data: new Uint8ClampedArray(Array.from(rows.join(''), (letter) => colors[letter]).flat()),
    }) as ImageData;

const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

const file = (bytes: number[] = signature, name = 'mascot.png', type = 'image/png') =>
    new File([new Uint8Array(bytes)], name, { type });

const canvas = (pixels: ImageData) => ({
    read: vi.fn<typeof browserCanvas.read>().mockResolvedValue(pixels),
    write: vi.fn<typeof browserCanvas.write>().mockReturnValue('data:image/png;base64,bWluZQ=='),
});

/** A chosen image, as it waits to be cut. */
const source = (...rows: string[]) => ({ pixels: image(...rows), preview: 'data:,' });

describe('inspecting a drawing', () => {
    it('leaves the empty margins out and takes the color there is most of', () => {
        expect(inspect(image(',....', '.gg..', '.gw..', '.....'))).toEqual({
            area: [1, 1, 2, 2],
            skin: '#00a040',
        });
    });

    it('looks only at the part asked for, and finds nothing in an empty one', () => {
        expect(inspect(image('g..', '..w'), [1, 0, 2, 2])).toEqual({ area: [2, 1, 1, 1], skin: '#ffffff' });
        expect(inspect(image('g..', '...'), [1, 0, 2, 2])).toBeNull();
    });

    it('knows a painted background from a drawing that reaches some of the corners', () => {
        expect(hasBackground(image('www', 'wgw', 'www'))).toBe(true);
        expect(hasBackground(image('gg', 'g.'))).toBe(false);
    });
});

describe('an own mascot', () => {
    it('offers an example the upload takes: a PNG with transparency, within the limit', () => {
        const example = readFileSync('public/maestro-template-chameleon.png');

        expect(Array.from(example.subarray(0, 8))).toEqual(signature);
        // A palette, and the chunk that gives its colors their transparency.
        expect(example[25]).toBe(3);
        expect(example.includes('tRNS')).toBe(true);
        expect(example.length).toBeLessThanOrEqual(maxBytes);
    });

    it('opens an image of any proportion, whole, to be cut', async () => {
        const fake = canvas(image('....', '.gg.'));

        expect(await openDrawing(file(), fake)).toEqual({
            pixels: expect.objectContaining({ width: 4, height: 2 }),
            preview: 'data:image/png;base64,bWluZQ==',
        });
        expect(fake.write).toHaveBeenCalledWith(expect.anything(), [0, 0, 4, 2], 2048);
    });

    it('refuses a painted background and an image with nothing to show', async () => {
        expect(await openDrawing(file(), canvas(image('www', 'wgw', 'www')))).toEqual({ error: 'background' });
        expect(await openDrawing(file(), canvas(image('..', ',.')))).toEqual({ error: 'empty' });
    });

    it('keeps a new image of only what shows inside the frame', () => {
        const fake = canvas(image('.'));
        const chosen = source('g...', '..g.', '....');

        expect(cutDrawing(chosen, { left: 1, top: -1, side: 4 }, fake)).toEqual({
            image: 'data:image/png;base64,bWluZQ==',
            skin: '#00a040',
            width: 1,
            height: 1,
        });
        expect(fake.write).toHaveBeenCalledWith(chosen.pixels, [2, 1, 1, 1], 768);
        expect(cutDrawing(chosen, { left: 3, top: 0, side: 1 }, fake)).toEqual({ error: 'empty' });
    });

    it('knows a PNG by its content, not by its name', async () => {
        const fake = canvas(image('.g', 'gg'));
        const jpeg = file([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0]);
        const svg = file(Array.from('<svg></svg>', (letter) => letter.charCodeAt(0)));

        expect(await openDrawing(jpeg, fake)).toEqual({ error: 'type' });
        expect(await openDrawing(svg, fake)).toEqual({ error: 'type' });
        expect(fake.read).not.toHaveBeenCalled();
        expect(await openDrawing(file(signature, 'mascot', ''), fake)).toHaveProperty('preview');
    });

    it('refuses a large file before reading it, and one that cannot be decoded', async () => {
        const fake = canvas(image('.g', 'gg'));
        const large = file([...signature, ...Array.from({ length: maxBytes }, () => 0)]);

        expect(await openDrawing(large, fake)).toEqual({ error: 'size' });
        expect(fake.read).not.toHaveBeenCalled();

        fake.read.mockRejectedValue(new Error('broken'));
        expect(await openDrawing(file(), fake)).toEqual({ error: 'invalid' });
    });
});
