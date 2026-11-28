export function generatePolarPlotSVG(doaArray: number[], bearingDeg: number, confidence: number, size: number = 200): string {
    const center = size / 2;
    const radius = (size / 2) - 10; // Padding

    // Background
    let svg = `<svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" xmlns="http://www.w3.org/2000/svg">`;
    svg += `<circle cx="${center}" cy="${center}" r="${radius}" fill="#111827" stroke="#374151" stroke-width="1" />`;

    // Grid rings
    for (let r = 0.25; r <= 1; r += 0.25) {
        svg += `<circle cx="${center}" cy="${center}" r="${radius * r}" fill="none" stroke="#374151" stroke-width="1" stroke-dasharray="2 2" />`;
    }

    // DOA Polygon
    if (doaArray && doaArray.length > 0) {
        const points: string[] = [];
        const len = doaArray.length;

        for (let i = 0; i < len; i++) {
            const rawPower = doaArray[i]; // Assumes 0-1 normalized
            const power = Math.min(1, Math.max(0, rawPower)); // Safety clip
            const angleDeg = (i * 360) / len;
            // Standard math: 0 is East (Right). 
            // Compass: 0 is North (Up).
            // We want to visualize consistent with map if possible.
            // In Leaflet map, North is Up.
            // If doaArray is North-aligned (Index 0 = North), then:
            // angle = -90 (Up) + i * step?
            // svg coord: 0 deg = right (X+). 90 deg = down (Y+).
            // We want 0 deg (Index 0) to be Up (Y-).
            // So we subtract 90 degrees from the standard SVG angle.

            const angleRad = ((angleDeg - 90) * Math.PI) / 180;

            const r = power * radius;
            const x = center + r * Math.cos(angleRad);
            const y = center + r * Math.sin(angleRad);
            points.push(`${x},${y}`);
        }

        svg += `<polygon points="${center},${center} ${points.join(' ')} ${center},${center}" fill="rgba(59, 130, 246, 0.5)" stroke="#3b82f6" stroke-width="1" />`;
    }

    // Bearing Line (Center Line)
    const bearingRad = ((bearingDeg - 90) * Math.PI) / 180;
    const bx = center + radius * Math.cos(bearingRad);
    const by = center + radius * Math.sin(bearingRad);

    svg += `<line x1="${center}" y1="${center}" x2="${bx}" y2="${by}" stroke="#ef4444" stroke-width="2" />`;

    // Confidence Cone (Optional)
    // Scale spread inversely with confidence. 
    // Higher confidence = Narrower cone.
    if (confidence !== undefined && confidence > 0) {
        // Use a base divisor that handles unscaled values. 
        // We'll use 50 as a "high confidence" anchor, but it's not a hard limit.
        // Spread = 45 / (1 + confidence/10) -- as confidence goes up, spread goes down.
        const spread = Math.max(2, 45 / (1 + confidence / 5)); 
        const a1 = ((bearingDeg - spread - 90) * Math.PI) / 180;
        const a2 = ((bearingDeg + spread - 90) * Math.PI) / 180;

        const x1 = center + radius * Math.cos(a1);
        const y1 = center + radius * Math.sin(a1);
        const x2 = center + radius * Math.cos(a2);
        const y2 = center + radius * Math.sin(a2);

        // Draw sector?
        // M center L x1 y1 A radius radius 0 0 1 x2 y2 Z
        // Large arc flag 0 usually for < 180
        // Sweep flag 1
        svg += `<path d="M ${center} ${center} L ${x1} ${y1} A ${radius} ${radius} 0 0 1 ${x2} ${y2} Z" fill="rgba(239, 68, 68, 0.2)" stroke="none" />`;
    }

    svg += `</svg>`;
    return svg;
}
