import { replaceNodeWithClone, loadTemplate, switchView} from "./utils"; "utils.js";
import { JsonParser } from "./jsonParser.js";
import { CaviDraggable } from "./draggable.js";
import { DomParser } from "./domParser.js";
import Language from "../../Language.js";
import { keepReuseDetails } from "../../reuseDetails.js";

let cmpJson = null;
let customCmpJson = null;
let textCmpJson = null;

let usedNew = false;

let ctrlPressed = false;

let undoQueue = [];

let loadedCmp = null;
let loadedRule; // as loaded, for what the form cannot hold

document.addEventListener("keydown", (evt) => {
    if (evt.key === "Control") {
        ctrlPressed = true;
    }
});

document.addEventListener("keydown", (evt) => {
    if (loadedCmp && ctrlPressed && evt.key === "s") {
        evt.preventDefault();
        saveCmp(loadedCmp);
    }
});

document.addEventListener("blur", (evt)=>{
    if (!evt.target.closest) return;
    let list = evt.target.closest("ul.list");

    if(list != null && evt.target.matches("input")) {
        if(evt.target.value.trim().length === 0) {
            evt.target.remove();
        }
    }
})

document.addEventListener("keyup", (evt) => {
    if (evt.key === "Control") {
        ctrlPressed = false;
    }
    if (evt.key === "z" && ctrlPressed) {
        evt.preventDefault();

        let undoObj = undoQueue.pop();

        if (undoObj != null) {
            if (undoObj.parent != null) {
                undoObj.parent.insertBefore(undoObj.element, undoObj.nextSibling);
            } else {
                undoObj.element.parentNode.removeChild(undoObj.element);
            }
        }
    }    
    if(evt.key === "Enter") {
        let list = evt.target.closest("ul.list");
        if(list != null) {
            let li = document.createElement("li");
            let input = document.createElement("input");
            input.setAttribute("size", 30);
            li.appendChild(input);
            list.appendChild(li);
            input.focus();
        }
    }
});

document.querySelector(".loadButton").addEventListener("click", () => {
    let selectedKey = document.querySelector("#knownRules").value;

    usedNew = true;

    loadFromCmpJson(cmpJson[selectedKey], selectedKey);
});

document.querySelector(".loadCustomButton").addEventListener("click", () => {
    let selectedKey = document.querySelector("#customRules").value;

    usedNew = true;

    loadFromCmpJson(customCmpJson[selectedKey], selectedKey);
});

document.querySelector(".deleteCustomButton").addEventListener("click", () => {
    let selectedKey = document.querySelector("#customRules").value;

    chrome.runtime.sendMessage("DeleteCustomRule|" + selectedKey, () => {
        reloadSelectors();
    });
});

document.querySelector(".loadTextButton").addEventListener("click", () => {
    try {
        let jsonString = document.querySelector("#inputArea").value;
        let json = JSON.parse(jsonString);

        delete json["$schema"];

        textCmpJson = json;

        loadFromJson(json, document.querySelector("#cmpSelector"));

        if (document.querySelector("#cmpSelector").querySelectorAll("option").length === 1) {
            usedNew = true;
            //Only 1 option, skip ahead
            document.querySelector("#selectCmp").click();
        } else {
            usedNew = false;
            switchView("step2");
        }
    } catch (e) {
        console.log("Unable to load from jsonString:", e);
    }
});

function reloadSelectors() {
    chrome.runtime.sendMessage("GetRuleList", (fetchedRules) => {
        let condensedJson = Object.assign({}, ...fetchedRules);

        delete condensedJson["$schema"];

        cmpJson = condensedJson;

        loadFromJson(condensedJson, document.querySelector("#knownRules"));
    });

    chrome.runtime.sendMessage("GetCustomRuleList", (customRules) => {
        delete customRules["$schema"];
        customCmpJson = customRules;

        loadFromJson(customRules, document.querySelector("#customRules"));
    });
}

reloadSelectors();

function loadFromJson(json, selectDom) {
    selectDom.innerHTML = "";
    Object.keys(json).forEach((key) => {
        let option = document.createElement("option");
        option.textContent = key;
        selectDom.appendChild(option);
    });
}

document.querySelector(".newButton").addEventListener("click", () => {
    usedNew = true;

    loadTemplate("cmp").then(async (cmpDom) => {
        for (const name of ["HIDE_CMP", "OPEN_OPTIONS", "DO_CONSENT", "SAVE_CONSENT", "UTILITY"]) {
            const method = await loadTemplate("method");
            const title = method.querySelector("[data-bind='name']");
            title.textContent = Language.getString(name);
            title.setAttribute("data-bind-method-name", name);
            cmpDom.querySelector("[data-plug='method']").appendChild(method);
        }

        loadFromDom(cmpDom, Language.getString("MY_CMP"));
    }).catch((e) => {
        console.error(e);
    });
});

document.querySelector("#selectCmp").addEventListener("click", () => {
    let selectedKey = document.querySelector("#cmpSelector").value;

    loadFromCmpJson(textCmpJson[selectedKey], selectedKey);
});

function loadFromCmpJson(json, selectedKey) {
    for (const name of ["HIDE_CMP", "UTILITY", "OPEN_OPTIONS", "DO_CONSENT", "SAVE_CONSENT"]) {
        if (!json.methods.some((method) => method.name === name)) {
            json.methods.push({ name, action: null });
        }
    }

    JsonParser.parseCmp(json).then((cmpDom) => {
        loadFromDom(cmpDom, selectedKey);
        loadedRule = json;
    }).catch((e) => {
        console.error(e);
    });
}

function loadFromDom(cmpDom, name) {
    loadedRule = undefined;
    undoQueue = [];

    document.querySelector(".step3 .rules").innerHTML = "";

    document.querySelector(".step3 .cmpName input").value = name;

    let saveButton = document.querySelector(".step3 .save");

    saveButton = replaceNodeWithClone(saveButton);

    saveButton.addEventListener("click", async () => {
        saveCmp(cmpDom);
    });

    loadedCmp = cmpDom;

    let exportButton = document.querySelector(".step3 .export");

    exportButton = replaceNodeWithClone(exportButton);

    exportButton.addEventListener("click", async () => {
        saveCmp(cmpDom, true);
    });

    document.querySelector(".step3 .rules").append(cmpDom);

    switchView("step3");

    setupDragging();
}

document.querySelector(".step2 .back").addEventListener("click", () => {
    switchView("step1");
    reloadSelectors();
});

document.querySelector(".step3 .back").addEventListener("click", () => {
    let shouldGoBack = confirm("You sure you want to go back? (Unsaved changes will be lost)");
    if (!shouldGoBack) {
        return;
    }

    if (usedNew) {
        switchView("step1");
        reloadSelectors();
    } else {
        switchView("step2");
    }
});

document.querySelector(".step4 .back").addEventListener("click", () => {
    switchView("step3");
});

document.querySelector(".step3 .collapse").addEventListener("click", (evt) => {
    Array.from(document.querySelectorAll(".step3 .rules [data-fold-name]")).forEach((elm) => {
        elm.classList.add("toggled");
    });
});

document.querySelector(".step3 .uncollapse").addEventListener("click", () => {
    Array.from(document.querySelectorAll(".step3 .rules [data-fold-name]")).forEach((elm) => {
        elm.classList.remove("toggled");
    });
});

switchView("step1");

async function saveCmp(dom, exportJson = false) {
    let json = keepReuseDetails(loadedRule, await DomParser.parseDom(dom));

    let cmpName = document.querySelector(".step3 .cmpName input").value;

    let rules = {};
    rules["$schema"] = "https://raw.githubusercontent.com/cavi-au/Consent-O-Matic/master/rules.schema.json";
    rules[cmpName] = json;

    let jsonString = JSON.stringify(rules, null, 4);

    if (exportJson) {
        document.querySelector(".step4 pre").innerHTML = "";
        document.querySelector(".step4 pre").innerText = jsonString;

        switchView("step4");

        const selection = window.getSelection();
        const range = document.createRange();
        range.selectNodeContents(document.querySelector(".step4 pre"));
        selection.removeAllRanges();
        selection.addRange(range);
        document.execCommand('copy');
    } else {
        chrome.runtime.sendMessage("AddCustomRule|" + jsonString);
    }
}

let caviDraggables = [];

function toggleClickHandler(evt) {
    if (evt.target.matches("[data-fold-name]")) {
        evt.target.classList.toggle("toggled");
    }
}

document.addEventListener("click", toggleClickHandler);

function setupDragging() {
    caviDraggables.forEach((draggable) => {
        draggable.destroy();
    });

    caviDraggables = [];

    setupDraggingForType("action");
    setupDraggingForType("domSelector");
    setupDraggingForType("detector");
    setupDraggingForType("consent");
    setupDraggingForType("matcher");

}

function setupDraggingForType(type) {
    document.querySelectorAll(".step3 .rules [data-type='" + type + "']").forEach((element) => {
        caviDraggables.push(new CaviDraggable(element, {
            dropSelector: "[data-plug='" + type + "'], .trashcan",
            cloneClass: "draggable-clone",
            onDrop: (draggable, dropTarget, hoverElm) => {
                handleDrop(draggable, dropTarget, hoverElm, type);
            }
        }));
    });

    document.querySelectorAll(".step3 .toolbox [data-type='" + type + "']").forEach((element) => {
        caviDraggables.push(new CaviDraggable(element, {
            dropSelector: "[data-plug='" + type + "']",
            cloneClass: "draggable-clone",
            onDrop: async (draggable, dropTarget, hoverElm) => {
                let templateId = type;
                if (draggable.hasAttribute("data-variant")) {
                    templateId = type + "_" + draggable.getAttribute("data-variant");
                }
                let template = await loadTemplate(templateId);

                //Automatically fill all domSelectors
                for (let elm of Array.from(template.querySelectorAll("[data-plug='domSelector']:empty:not([data-bind='childFilter'])"))) {
                    let domSelectorTemplate = await loadTemplate("domSelector");
                    elm.appendChild(domSelectorTemplate);
                }

                //Automatically fill all domSelectorChilds
                for (let elm of Array.from(template.querySelectorAll("[data-plug='domSelectorChild']:empty"))) {
                    let domSelectorChildTemplate = await loadTemplate("domSelectorChild");
                    elm.appendChild(domSelectorChildTemplate);
                }

                //Automatically insert consent
                for (let elm of Array.from(template.querySelectorAll("[data-plug='consent']:empty"))) {
                    let consentTemplate = await loadTemplate("consent");
                    elm.appendChild(consentTemplate);
                }

                handleDrop(template, dropTarget, hoverElm, type);
            }
        }));
    });
}

async function handleDrop(draggable, dropTarget, hoverElm, type) {
    function cloneClickHandler(evt) {
        evt.stopImmediatePropagation();
    }

    document.addEventListener("click", cloneClickHandler, {
        "capture": true,
        "once": true
    });

    setTimeout(()=>{
        try {
            document.removeEventListener("click", cloneClickHandler, {
                "capture": true,
                "once": true
            });
        } catch(e) {
            console.warn(e);
        }
    }, 0);
    
    let insertElement = hoverElm;
    if (insertElement !== dropTarget) {
        while (insertElement != null && !insertElement.matches("[data-type='" + type + "']")) {
            insertElement = insertElement.parentNode;
        }
    }

    if (insertElement === dropTarget) {
        insertElement = null;
    }

    if (dropTarget.matches(".trashcan")) {
        undoQueue.push({
            parent: draggable.parentNode,
            nextSibling: draggable.nextSibling,
            element: draggable
        });
        draggable.parentNode.removeChild(draggable);
        return;
    }

    if (!dropTarget.matches(":empty, [data-multiple='true']")) {
        return;
    }

    if (ctrlPressed) {
        let clone = draggable.cloneNode(true);
        let cloneSelects = Array.from(clone.querySelectorAll("select"));
        let origSelects = Array.from(draggable.querySelectorAll("select"));

        if (cloneSelects.length !== origSelects.length) {
            console.log("Something weird is happening!");
        } else {
            for (let i = 0; i < cloneSelects.length; i++) {
                cloneSelects[i].value = origSelects[i].value;
            }
        }

        draggable = clone;
    }

    undoQueue.push({
        parent: draggable.parentNode,
        nextSibling: draggable.nextSibling,
        element: draggable
    });

    if (dropTarget.matches("[data-multiple='true']") && insertElement != null) {
        let insertParent = insertElement.parentNode;

        let insertId = -1;
        let ourId = -1;
        let i = 0;
        for (let elm of Array.from(insertParent.children)) {
            if (insertElement == elm) {
                insertId = i;
            }
            if (draggable == elm) {
                ourId = i;
            }
            i++;
        }

        if (ourId == -1) {
            //We were not already inserted, insert right before insertElement
            insertParent.insertBefore(draggable, insertElement);
        } else {
            //We were already in the list somewhere
            if (ourId < insertId) {
                //Dragging down
                insertParent.insertBefore(draggable, insertElement.nextSibling);
            } else {
                //Dragging up
                insertParent.insertBefore(draggable, insertElement);
            }
        }

    } else {
        //We are empty, or a multicontainer with no insertElement selected, just insert
        dropTarget.appendChild(draggable);

    }

    setupDragging();
}

function updateTitles() {
    document.querySelectorAll("div[data-fold-name]").forEach((div)=>{
        let extraFoldName = "";

        let consents = div.querySelectorAll("[data-type='consent']");

        if(consents.length === 1) {
            let select = consents[0].querySelector("[data-bind='type'] select");
            let text = select.querySelector("[value='"+select.value+"'").textContent;

            extraFoldName = " - "+text;
        }

        div.setAttribute("data-fold-extra-name", extraFoldName);
    });
}

let observer = new MutationObserver((mutations)=>{
    updateTitles();
});

observer.observe(document.body, {
    childList: true,
    subtree: true
});

document.addEventListener("input", ()=>{
    updateTitles();
});

document.querySelector("button.addmethod").addEventListener("click", async ()=>{
    let promptMsg = Language.getString("ADD_METHOD_PROMPT");
    let methodName = window.prompt(promptMsg);

    if(methodName != null) {
        methodName = methodName.toUpperCase();

        let methodDom = await JsonParser.loadTemplate("method", {
            "name": methodName,
            "custom": true
        });

        document.querySelector("[data-type='cmp'] > [data-plug='method']").appendChild(methodDom);
    }
});

window.addEventListener("DOMContentLoaded", async ()=>{
    await Language.loadDebugSetting();
    Language.doLanguage();
});
