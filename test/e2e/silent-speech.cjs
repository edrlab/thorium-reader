// The navigator runs in the isolated webview preload world. Hold each utterance
// until the user moves or pauses, without sending book text to a speech provider.
if (process.isMainFrame && ["httpsr2:", "thoriumhttps:"].includes(location.protocol)) {
    window.addEventListener("DOMContentLoaded", () => {
        document.documentElement.dataset.silentSpeech = "ready";
    }, { once: true });
    let current;
    Object.defineProperty(speechSynthesis, "speaking", { get: () => !!current });
    speechSynthesis.getVoices = () => [];
    speechSynthesis.cancel = () => {
        current = undefined;
        delete document.documentElement.dataset.spoken;
    };
    speechSynthesis.speak = utterance => {
        current = utterance;
        document.documentElement.dataset.spoken = utterance.text;
        document.documentElement.dataset.rate = String(utterance.rate);
    };
}
