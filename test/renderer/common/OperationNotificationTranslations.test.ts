import { afterAll, expect, test } from "@jest/globals";
import { setLocale, translate } from "readium-desktop/common/services/translator";

afterAll(async () => { await setLocale("en"); });

test.each([
    ["en", "Unable to determine your reading position. Try again."],
    ["fr", "Impossible de déterminer votre position de lecture. Réessayez."],
    ["es", "Unable to determine your reading position. Try again."],
] as const)("reading-position errors are meaningful in %s", async (locale, expected) => {
    await setLocale(locale);
    expect(translate("message.notifications.readingPositionFailed")).toBe(expected);
});

test.each([
    ["en", "Another profile operation is in progress. Wait for it to finish, then try again."],
    ["fr", "Une autre opération sur un profil est en cours. Attendez qu’elle se termine, puis réessayez."],
    ["es", "Another profile operation is in progress. Wait for it to finish, then try again."],
] as const)("profile-busy warnings are meaningful in %s", async (locale, expected) => {
    await setLocale(locale);
    expect(translate("message.notifications.profileBusy")).toBe(expected);
});

const englishProfileMessages = [
    "A newer version of this profile is already installed. Thorium is activating it.",
    "The profile version is the same, but the content differs. Thorium kept the installed profile. Contact the profile provider.",
    "Unable to remove this profile. Try again.",
];

test.each([
    ["en", englishProfileMessages],
    ["fr", [
        "Une version plus récente de ce profil est déjà installée. Activation en cours.",
        "La version du profil est identique, mais son contenu diffère. Thorium a conservé le profil installé. Contactez son fournisseur.",
        "Impossible de supprimer ce profil. Réessayez.",
    ]],
    ["es", englishProfileMessages],
] as const)("profile import and deletion notices use the locale or English fallback in %s", async (locale, expected) => {
    await setLocale(locale);
    expect([
        translate("message.notifications.profileOlderVersion"),
        translate("message.notifications.profileVersionConflict"),
        translate("message.notifications.profileDeleteFailed"),
    ]).toEqual(expected);
});
