import GDPRConfig from './GDPRConfig.js';
import Language from './Language.js';

let frontTab = document.querySelector(".fronttab");
if (frontTab){
    chrome.tabs.query({
        active: true,
        currentWindow: true
    }, (tabs) => {
        const urlObj = new URL(tabs[0].url);
        const url = urlObj.host;

        let activeInput = document.querySelector(".siteselector input");
        document.querySelector("#site").textContent = url;
        document.querySelector("#teach").addEventListener("click", function () {
            chrome.tabs.sendMessage(tabs[0].id, "StartTeach");
            window.close();
        });
        document.querySelector("#settings").addEventListener("click", function () {
            chrome.runtime.openOptionsPage();
            window.close();
        });

        GDPRConfig.isActive(url).then((active) => {
            activeInput.checked = active;
        });
        activeInput.addEventListener("input", () => {
            GDPRConfig.setPageActive(url, activeInput.checked);
        });
    });

    window.addEventListener("DOMContentLoaded", async ()=>{
        await Language.loadDebugSetting();
        Language.doLanguage();
    });
}