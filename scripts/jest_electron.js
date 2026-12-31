throw new Error(
    'Jest tried to load Electron. Mock the importing module or use jest.mock("electron", factory) for the Electron APIs your test needs.',
);
