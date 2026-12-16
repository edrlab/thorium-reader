import { expect, test } from "@jest/globals";
import { selectProfileLogo } from "readium-desktop/common/readium/customization/selectProfileLogo";

const square = { rel: "logo", href: "square.png", width: 120, height: 120 };
const wide = { rel: "logo", href: "wide.png", width: 240, height: 60 };

test("breaks symmetric aspect ratio ties by resolution, then manifest order", () => {
    const exact = { ...square, width: 60, height: 60 };
    expect(selectProfileLogo([wide, square, exact], 120, 60, 1)).toBe(exact);
    expect(selectProfileLogo([wide, square], 120, 60, 1)).toBe(wide);
    expect(selectProfileLogo([square, wide], 120, 60, 1)).toBe(square);
    expect(selectProfileLogo([square, wide], 120.5, 60, 1)).toBe(wide);
    expect(selectProfileLogo([wide, square], 119.5, 60, 1)).toBe(square);
});

test("selects the smallest sufficient raster for the contained image, or the largest when upscaling", () => {
    const small = { ...wide, href: "small.png", width: 120, height: 30 };
    const large = { ...wide, href: "large.png", width: 360, height: 90 };
    const logos = [large, small, wide];
    expect(selectProfileLogo(logos, 96, 32, 1)).toBe(small);
    expect(selectProfileLogo(logos, 120, 40, 1)).toBe(small);
    expect(selectProfileLogo(logos, 120, 40, 1.25)).toBe(wide);
    expect(selectProfileLogo(logos, 120, 40, 2)).toBe(wide);
    expect(selectProfileLogo(logos, 320, 60, 1)).toBe(wide);
    expect(selectProfileLogo(logos, 320, 60, 2)).toBe(large);
});

test("prefers SVG to exact raster matches only at the best aspect ratio", () => {
    const vector = { ...wide, href: "logo", type: "image/svg+xml", width: 4, height: 1 };
    const inferred = { ...wide, href: "wide.svg" };
    expect(selectProfileLogo([wide, vector, inferred], 240, 60, 1)).toBe(vector);
    expect(selectProfileLogo([wide, inferred, vector], 240, 60, 1)).toBe(inferred);
    expect(selectProfileLogo([vector, square], 240, 240, 2)).toBe(square);
});

test("uses the first logo until both the container and at least one logo have usable dimensions", () => {
    const welcome = { ...wide, rel: "welcome-screen" };
    const legacy = { rel: "logo", href: "legacy.svg" };
    const incomplete = [welcome, legacy, { ...wide, height: undefined }, { ...wide, width: 0 }, { ...wide, height: 60.5 }];
    expect(selectProfileLogo([welcome], 240, 60, 1)).toBeUndefined();
    expect(selectProfileLogo(incomplete, 240, 60, 1)).toBe(legacy);
    expect(selectProfileLogo([...incomplete, square], 240, 0, 1)).toBe(legacy);
    expect(selectProfileLogo([...incomplete, square], 240, 60, 1)).toBe(square);
});
