/** A turn of a ring that starts at the top, as the `d` of a path. Shares are of the whole turn, from 0 to 100. */
export function arc(center: number, radius: number, from: number, to: number) {
    const point = (share: number) => {
        const angle = (share / 100) * 2 * Math.PI - Math.PI / 2;

        return `${(center + radius * Math.cos(angle)).toFixed(3)} ${(center + radius * Math.sin(angle)).toFixed(3)}`;
    };
    // A whole turn would end where it starts, and draw nothing.
    const end = Math.min(to, from + 99.99);

    return `M${point(from)}A${radius} ${radius} 0 ${end - from > 50 ? 1 : 0} 1 ${point(end)}`;
}
