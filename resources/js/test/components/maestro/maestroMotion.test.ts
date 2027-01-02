import { describe, expect, it } from 'vitest';
import {
    advance,
    computePose,
    easeExpression,
    gazeTowards,
    initialState,
    type Mood,
    moods,
    pupilOffsets,
} from '@/components/maestro/maestroMotion';
import { eyes } from '@/components/maestro/maestroRig';
// The strings the approved prototype wrote to each part's style, captured from it in a browser.
import prototypePoses from './prototypePoses.json';

const noBlinkRandom = () => 0.5;

/** Runs the state forward in 60 fps steps. */
function run(state = initialState(), seconds: number, random = noBlinkRandom) {
    const lids: number[] = [];
    for (let elapsed = 0; elapsed < seconds; elapsed += 1 / 60) {
        state = advance(state, 1 / 60, 1, random);
        lids.push(state.lid);
    }

    return { state, lids };
}

const degrees = (transform: string) => Number.parseFloat(transform.slice('rotate('.length));

describe('computePose', () => {
    it.each(prototypePoses)('matches the prototype at %j', ({ input, written }) => {
        const state = {
            ...initialState(),
            time: input.time,
            beat: (input.time * 2 * Math.PI) / 2.3,
            lean: input.lean ?? { x: 0, y: 0 },
            gaze: { x: 0, y: 0, w: 0, tx: 0, ty: 0, tw: 0, ...input.gaze },
            lid: input.lid ?? 0,
        };

        const pose = computePose(state, { entering: !input.still, still: Boolean(input.still) });

        expect({
            'rig.transform': pose.rig,
            'rig.opacity': pose.opacity,
            'shadow.opacity': pose.opacity,
            'torso.transform': pose.torso,
            'shadow.transform': pose.shadow,
            'rightArm.transform': pose.rightArm,
            'leftArm.transform': pose.leftArm,
            'leftFoot.transform': pose.leftFoot,
            'rightFoot.transform': pose.rightFoot,
            'pupil0.transform': pose.eyes[0].pupil,
            'lid0.transform': pose.eyes[0].lid,
            'pupil1.transform': pose.eyes[1].pupil,
            'lid1.transform': pose.eyes[1].lid,
        }).toEqual(written);
    });

    it('holds its expression when movement is reduced', () => {
        const pose = computePose(initialState(), { expression: moods.downcast, entering: false, still: true });

        expect(pose.eyes[0].lid).toBe('translateY(-82.00%)');
        expect(degrees(pose.rightArm)).toBe(moods.downcast.rightArm);
    });

    it('lets the pointer take the eyes from where the expression rests them', () => {
        const state = { ...initialState(), gaze: { x: -1, y: 0, w: 1, tx: -1, ty: 0, tw: 1 } };
        const pupil = (mood: Mood) =>
            computePose(state, { expression: moods[mood], entering: false, still: false }).eyes[0].pupil;

        expect(pupil('attentive')).toBe(pupil('conducting'));
    });

    it('eases from one expression into another', () => {
        const soon = easeExpression(moods.conducting, moods.downcast, 0.05);
        let later = soon;

        for (let step = 0; step < 200; step++) {
            later = easeExpression(later, moods.downcast, 0.05);
        }

        expect(soon.tilt).toBeGreaterThan(0);
        expect(soon.tilt).toBeLessThan(moods.downcast.tilt);
        expect(later.tilt).toBeCloseTo(moods.downcast.tilt, 3);
    });
});

describe('eyes', () => {
    it('never push a pupil past the white, whatever the direction', () => {
        for (let step = 0; step < 16; step++) {
            const angle = (step / 16) * 2 * Math.PI;
            const offsets = pupilOffsets({ x: Math.cos(angle), y: Math.sin(angle) }, 1);

            offsets.forEach(([x, y], index) => {
                const [reachX, reachY] = eyes[index].reach;
                expect(Math.hypot(x / reachX, y / reachY)).toBeLessThanOrEqual(1 + Number.EPSILON * 4);
            });
        }
    });

    it('look towards the pointer, at full reach only when it is away from the face', () => {
        const character = { left: 0, top: 0, width: 100, height: 100 };

        expect(gazeTowards({ x: 1000, y: 43 }, character)).toEqual({ x: 1, y: 0 });
        expect(gazeTowards({ x: 42, y: 43 }, character)).toEqual({ x: 0, y: 0 });
    });
});

describe('advance', () => {
    it('does not change the state it is given', () => {
        const state = initialState();

        advance(state, 0.05, 1);

        expect(state).toEqual(initialState());
    });

    it('keeps the arms moving smoothly when the tempo changes long after it appeared', () => {
        let { state } = run(initialState(), 60);
        let expression = moods.conducting;
        const arm = () => degrees(computePose(state, { expression, entering: false, still: false }).rightArm);
        let previous = arm();

        for (const mood of [moods.eager, moods.pensive, moods.conducting]) {
            for (let frame = 0; frame < 60; frame++) {
                expression = easeExpression(expression, mood, 1 / 60);
                state = advance(state, 1 / 60, expression.tempo, noBlinkRandom);

                expect(Math.abs(arm() - previous)).toBeLessThan(3);
                previous = arm();
            }
        }
    });

    it('blinks after 1.8 seconds, closing fully and opening again', () => {
        const before = run(initialState(), 1.75);
        expect(Math.max(...before.lids)).toBe(0);

        const during = run(before.state, 0.4);

        expect(Math.max(...during.lids)).toBe(1);
        expect(during.state.lid).toBe(0);
        expect(during.state.blink).toBeNull();
    });

    it('waits 2 to 6.2 seconds for the next blink, or follows at once', () => {
        const nextWait = (value: number) => {
            const { state } = run(initialState(), 2.2, () => value);

            return state.nextBlinkAt - 1.8;
        };

        expect(nextWait(0.18)).toBeGreaterThan(2);
        expect(nextWait(0.999)).toBeLessThan(6.6);
        expect(nextWait(0.1)).toBeLessThan(0.5);
    });

    it('eases the eyes and the body towards the pointer', () => {
        const state = initialState();
        state.gaze = { ...state.gaze, tx: 1, tw: 1 };

        const soon = run(state, 0.1).state;
        const later = run(state, 3).state;

        expect(soon.gaze.x).toBeGreaterThan(0);
        expect(soon.gaze.x).toBeLessThan(1);
        expect(later.gaze.x).toBeCloseTo(1, 3);
        expect(later.lean.x).toBeCloseTo(1, 3);
    });
});
