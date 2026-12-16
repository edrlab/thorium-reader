import { describe, expect, it } from "@jest/globals";
import type { ICustomizationLink } from "readium-desktop/common/readium/customization/manifest";
import { selectProfileLogo } from "readium-desktop/renderer/library/customization/logo";

const logo = (href: string, width?: number, height?: number, type?: string): ICustomizationLink =>
    ({ rel: "logo", href, width, height, type });
const wide = { width: 180, height: 60, devicePixelRatio: 1 };
const select = (images: ICustomizationLink[], area = wide) => selectProfileLogo(images, area)?.href;

describe("profile logo selection", () => {
    it("only considers logos", () => {
        expect(select([{ rel: "image", href: "other.png", width: 180, height: 60 }, logo("logo.png", 10, 10)])).toBe("logo.png");
        expect(select([{ rel: "image", href: "other.png" }])).toBeUndefined();
        expect(selectProfileLogo(undefined, wide)).toBeUndefined();
    });

    it("prefers the closest aspect ratio over resolution", () => {
        const images = [logo("square.png", 1000, 1000), logo("wide.png", 90, 30)];
        expect(select(images)).toBe("wide.png");
        expect(select(images, { width: 50, height: 60, devicePixelRatio: 1 })).toBe("square.png");
    });

    it("prefers the smallest image that needs no upscaling, for the pixel ratio", () => {
        const images = [logo("4x.png", 720, 240), logo("1x.png", 180, 60), logo("2x.png", 360, 120)];
        expect(select(images)).toBe("1x.png");
        expect(select(images, { ...wide, devicePixelRatio: 1.5 })).toBe("2x.png");
        expect(select(images, { ...wide, devicePixelRatio: 2 })).toBe("2x.png");
    });

    it("accepts an exact match despite floating-point noise", () => {
        const area = { width: 200, height: 200, devicePixelRatio: 1.1 };
        expect(select([logo("large.png", 440, 440), logo("exact.png", 220, 220)], area)).toBe("exact.png");
    });

    it("falls back to the largest image when all need upscaling", () => {
        expect(select([logo("small.png", 30, 10), logo("large.png", 90, 30), logo("medium.png", 60, 20)])).toBe("large.png");
    });

    it("treats SVG as resolution-independent", () => {
        const svg = logo("logo.svg", 3, 1);
        expect(select([logo("large.png", 720, 240), svg])).toBe("logo.svg");
        expect(select([logo("small.png", 90, 30), svg])).toBe("logo.svg");
        expect(select([logo("small.png", 90, 30), logo("vector", 3, 1, "image/svg+xml")])).toBe("vector");
    });

    it("preserves manifest order between equivalent images", () => {
        expect(select([logo("a.png", 180, 60), logo("b.png", 180, 60), logo("c.svg", 3, 1)])).toBe("a.png");
        expect(select([logo("c.svg", 3, 1), logo("a.png", 180, 60)])).toBe("c.svg");
    });

    it("uses the first logo when none declares a valid size", () => {
        expect(select([logo("a.svg"), logo("b.svg", 0, 60), logo("c.svg", NaN, 1)])).toBe("a.svg");
        expect(select([logo("a.svg"), logo("b.png", 10, 10)])).toBe("b.png");
    });
});
