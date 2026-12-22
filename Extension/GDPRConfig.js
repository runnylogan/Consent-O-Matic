import { localGet, localSet, syncGet, syncSet } from "./storage.js";

let customRuleChain = Promise.resolve();

export default class GDPRConfig {
    static getStatistics() {
        return localGet("statistics", { clicks: 0, cmps: {} });
    }

    static setStatistics(entries) {
        return localSet("statistics", entries);
    }

    static async getConsentValues() {
        return Object.assign({}, GDPRConfig.defaultValues, await syncGet("consentValues", GDPRConfig.defaultValues));
    }

    static async getDebugValues() {
        return Object.assign({}, GDPRConfig.defaultDebugFlags, await syncGet("debugFlags", {}));
    }

    static async getGeneralSettings() {
        return Object.assign({}, GDPRConfig.defaultSettings, await syncGet("generalSettings", {}));
    }

    static getCustomRuleLists() {
        return localGet("customRuleLists", {});
    }

    /**
     * The one way to change the saved rules based on what is already there: change(current) returns the new set.
     * Changes are taken one at a time, across the background and options pages, so none overwrites another.
     */
    static updateCustomRuleLists(change) {
        const apply = async () => {
            await GDPRConfig.setCustomRuleLists(change(await GDPRConfig.getCustomRuleLists()));
        };
        if (globalThis.navigator?.locks) return navigator.locks.request("consent-o-matic-custom-rules", apply);
        const run = customRuleChain.then(apply);
        customRuleChain = run.catch(() => {});
        return run;
    }

    static setCustomRuleLists(lists) {
        return localSet("customRuleLists", lists);
    }

    static getRuleLists() {
        return syncGet("ruleLists", GDPRConfig.defaultRuleLists);
    }

    static setRuleLists(lists) {
        return syncSet("ruleLists", lists);
    }

    static async removeRuleList(list) {
        const ruleLists = await GDPRConfig.getRuleLists();
        await GDPRConfig.setRuleLists(ruleLists.filter((ruleList) => ruleList !== list));
    }

    static async addRuleList(list) {
        const ruleLists = await GDPRConfig.getRuleLists();
        ruleLists.push(list);
        await GDPRConfig.setRuleLists(ruleLists);
    }

    static async isActive(url) {
        return (await syncGet("disabledPages", {}))[url] == null;
    }

    static async setPageActive(url, active) {
        const disabledPages = await syncGet("disabledPages", {});
        if (active) {
            delete disabledPages[url];
        } else {
            disabledPages[url] = true;
        }
        await syncSet("disabledPages", disabledPages);
    }

    static async getDebugFlags() {
        const debugValues = await GDPRConfig.getDebugValues();
        return [
            ["clickDelay", "[[CLICK_DELAY_DESCRIPTION]]"],
            ["skipSubmit", "[[SKIP_SUBMIT_DESCRIPTION]]"],
            ["paintMatchers", "[[PAINT_MATCHERS_DESCRIPTION]]"],
            ["debugClicks", "[[DEBUG_CLICKS_DESCRIPTION]]"],
            ["alwaysForceRulesUpdate", "[[ALWAYS_FORCE_UPDATE_DESCRIPTION]]"],
            ["skipHideMethod", "[[SKIP_HIDE_DESCRIPTION]]"],
            ["debugLog", "[[EXTRA_DEBUG_DESCRIPTION]]"],
            ["debugRules", "[[RULES_DEBUG_DESCRIPTION]]"],
            ["debugTranslations", "[[DEBUG_TRANSLATION_DESCRIPTION]]"],
            ["skipSubmitConfirmation", "[[SKIP_SUBMIT_CONFIRMATION]]"],
            ["dontHideProgressDialog", "Dont hide ConsentOMatic progress dialog"],
            ["skipOpenMethod", "Executing the program except for the open method"],
            ["autoOpenOptionsTab", "Automatically open the options tab next time the extension loads"]
        ].map(([name, description]) => ({ name, description, value: debugValues[name] }));
    }

    static async getConsentTypes() {
        let consentValues = await GDPRConfig.getConsentValues();

        return [
            {
                "name": "PREFERENCES_NAME",
                "description": "PREFERENCES_DESCRIPTION",
                "type": "A",
                "value": consentValues.A
            },
            {
                "name": "PERFORMANCE_NAME",
                "description": "PERFORMANCE_DESCRIPTION",
                "type": "B",
                "value": consentValues.B
            },
            {
                "name": "INFORMATION_NAME",
                "description": "INFORMATION_DESCRIPTION",
                "type": "D",
                "value": consentValues.D
            },
            {
                "name": "CONTENT_NAME",
                "description": "CONTENT_DESCRIPTION",
                "type": "E",
                "value": consentValues.E
            },
            {
                "name": "AD_NAME",
                "description": "AD_DESCRIPTION",
                "type": "F",
                "value": consentValues.F
            },
            {
                "name": "OTHER_NAME",
                "description": "OTHER_DESCRIPTION",
                "type": "X",
                "value": consentValues.X
            }
        ];
    }

    static setConsentValues(consentValues) {
        return syncSet("consentValues", Object.assign({}, GDPRConfig.defaultValues, consentValues));
    }

    static setDebugValues(newDebugValues) {
        return syncSet("debugFlags", newDebugValues);
    }

    static setGeneralSettings(newGeneralSettings) {
        return syncSet("generalSettings", newGeneralSettings);
    }
}

GDPRConfig.defaultValues = {
    "A": false,
    "B": false,
    "D": false,
    "E": false,
    "F": false,
    "X": false
};

GDPRConfig.defaultSettings = {
    "hideInsteadOfPIP": false
}

GDPRConfig.defaultDebugFlags = {
    "clickDelay": false,
    "skipSubmit": false,
    "paintMatchers": false,
    "debugClicks": false,
    "alwaysForceRulesUpdate": false,
    "skipHideMethod": false,
    "debugLog": false,
    "debugRules": false,
    "debugTranslations": false,
    "skipSubmitConfirmation": false,
    "dontHideProgressDialog": false,
    "skipOpenMethod": false,
    "autoOpenOptionsTab": true
};

GDPRConfig.defaultRuleLists = [
    "https://raw.githubusercontent.com/cavi-au/Consent-O-Matic/master/rules-list.json",
];
