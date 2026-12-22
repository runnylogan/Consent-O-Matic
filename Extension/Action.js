import ConsentEngine from "./ConsentEngine.js";
import Consent from "./Consent.js";
import Tools from "./Tools.js";

export default class Action {
    static createAction(config, cmp) {
        try {
            switch (config.type) {
                case "click": return new ClickAction(config, cmp);
                case "multiclick": return new MultiClickAction(config, cmp);
                case "list": return new ListAction(config, cmp);
                case "consent": return new ConsentAction(config, cmp);
                case "ifcss": return new IfCssAction(config, cmp);
                case "waitcss": return new WaitCssAction(config, cmp);
                case "foreach": return new ForEachAction(config, cmp);
                case "hide": return new HideAction(config, cmp);
                case "slide": return new SlideAction(config, cmp);
                case "close": return new CloseAction(config, cmp);
                case "wait": return new WaitAction(config, cmp);
                case "ifallowall": return new IfAllowAllAction(config, cmp);
                case "ifallownone": return new IfAllowNoneAction(config, cmp);
                case "runrooted": return new RunRootedAction(config, cmp);
                case "runmethod": return new RunMethodAction(config, cmp);
                default: throw "Unknown action type: " + config.type;
            }
        } catch (e) {
            if(ConsentEngine.debugValues.debugLog) {
                console.error(e);
            }
            return new NopAction(config, cmp);
        }
    }

    constructor(config) {
        const self = this;

        this.config = config;

        if(ConsentEngine.debugValues.debugLog) {
            //Override execute, with logging variant
            let realExecute = this.execute;

            this.execute = async function (param) {
                self.logStart(param);
                try {
                    await realExecute.call(self, param);
                } catch (e) {
                    console.error(e);
                }
                self.logEnd();
            }
        }
    }

    get timeout() {
        if (this.config.timeout != null) {
            return this.config.timeout;
        } else {
            if (ConsentEngine.debugValues.clickDelay) {
                return 150;
            } else if(ConsentEngine.singleton.pipEnabled) {
                // Reduce click wait based on number of clicks
                if (ConsentEngine.singleton.getClicksSoFar()>100) return 0;
                if (ConsentEngine.singleton.getClicksSoFar()>20) return 1;
                if (ConsentEngine.singleton.getClicksSoFar()>5) return 10;
                return 100;
            } else {
                return 0;
            }
        }
    }

    logStart(param) {
        if (ConsentEngine.debugValues.debugLog) {
            console.group(this.constructor.name + ":", this.config, param);
        }
    }

    logEnd() {
        if (ConsentEngine.debugValues.debugLog) {
            console.groupEnd();
        }
    }

    async execute(param) {
        console.log("Remember to overrride execute()", this.constructor.name);
    }

    async waitTimeout(timeout) {
        return new Promise((resolve) => {
            setTimeout(() => { resolve(); }, timeout);
        });
    }

    getNumSteps() {
        console.warn("Missing getNumSteps on: "+this.constructor.name);
        return 0;
    }
}

/** Runs trueAction or falseAction, whichever the subclass's test(param) picks. */
class BranchAction extends Action {
    constructor(config, cmp) {
        super(config);
        this.cmp = cmp;

        if (config.trueAction != null) {
            this.trueAction = Action.createAction(config.trueAction, cmp);
        }

        if (config.falseAction != null) {
            this.falseAction = Action.createAction(config.falseAction, cmp);
        }
    }

    async execute(param) {
        await (this.test(param) ? this.trueAction : this.falseAction)?.execute(param);
    }

    getNumSteps() {
        return Math.round(((this.trueAction?.getNumSteps() ?? 0) + (this.falseAction?.getNumSteps() ?? 0)) / 2);
    }
}

class ListAction extends Action {
    constructor(config, cmp) {
        super(config);

        this.actions = [];
        config.actions.forEach((actionConfig) => {
            this.actions.push(Action.createAction(actionConfig, cmp));
        });
    }

    async execute(param) {
        for (let action of this.actions) {
            await action.execute(param);
        }
    }

    getNumSteps() {
        let steps = 0;

        this.actions.forEach((action)=>{
            steps += action.getNumSteps();
        });

        return steps;
    }
}

class CloseAction extends Action {
    constructor(config, cmp) {
        super(config);
    }

    async execute(param) {
        window.close();
        return 1; // Closing window counts as a click
    }

    getNumSteps() {
        return 1;
    }
}

class WaitAction extends Action {
    constructor(config, cmp) {
        super(config);
    }

    async execute(param) {
        await this.waitTimeout(this.config.waitTime);
    }

    getNumSteps() {
        return 1;
    }
}

class ClickAction extends Action {
    constructor(config, cmp) {
        super(config);
        this.cmp = cmp;
    }

    async execute(param) {
        let result = Tools.find(this.config);

        if (result.target != null) {
            let pipScroll = false;
            if(ConsentEngine.singleton.pipEnabled) {
                pipScroll = result.target.closest(".ConsentOMatic-CMP-PIP") != null;
            }
    
            let isShowing = result.target.offsetHeight !== 0;

            if (isShowing && (ConsentEngine.debugValues.clickDelay || pipScroll)) {
                result.target.scrollIntoView({
                    behavior: "smooth",
                    block: "center",
                    inline: "center"
                });
            }

            if(isShowing && this.config.noTimeout !== true) {
                await this.waitTimeout(this.timeout);
            }

            if (ConsentEngine.debugValues.debugClicks) {
                console.log("Clicking: [openInTab: " + this.config.openInTab + "]", result.target);
            }

            if (ConsentEngine.debugValues.clickDelay || pipScroll) {
                result.target.focus({ preventScroll: true });
            }

            if (this.config.openInTab) {
                //Handle osx behaving differently?
                result.target.dispatchEvent(new MouseEvent("click", { ctrlKey: true, shiftKey: true }));
            } else {
                result.target.click();
            }

            ConsentEngine.singleton.registerClick();

            if(isShowing && this.config.noTimeout !== true) {
                await this.waitTimeout(this.timeout);
            }
        }
    }

    getNumSteps() {
        return 1;
    }
}

class MultiClickAction extends Action {
    constructor(config, cmp) {
        super(config);
        this.cmp = cmp;
    }

    async execute(param) {
        let results = Tools.find(this.config, true);
        if (ConsentEngine.debugValues.debugClicks) {
            console.log("MultiClicking:", results);
        }
	results.forEach(result=>{
	    if (result.target!=null){
		result.target.click();
	    }
	});
        
        // TODO: Register more clicks simultaneously
	results.forEach(result=>{
	    if (result.target!=null){
    		ConsentEngine.singleton.registerClick();
    	    }
    	});
        
        // TODO: Consider how this should be shown in PiP?
    }

    getNumSteps() {
        return 50; // STUB: Poor estimate
    }
}

class ConsentAction extends Action {
    constructor(config, cmp) {
        super(config);

        let self = this;

        this.consents = [];

        this.config.consents.forEach((consentConfig) => {
            self.consents.push(new Consent(consentConfig, cmp));
        });
    }

    async execute(consentTypes) {
        for (let consent of this.consents) {
            let shouldBeEnabled = false;

            if (consentTypes.hasOwnProperty(consent.type)) {
                shouldBeEnabled = consentTypes[consent.type];
            }

            await consent.setEnabled(shouldBeEnabled);
        }
    }

    getNumSteps() {
        return 1;
    }
}

class IfCssAction extends BranchAction {
    test() {
        return Tools.find(this.config).target != null;
    }
}

class WaitCssAction extends Action {
    constructor(config, cmp) {
        super(config);
    }

    async execute(param) {
        const negated = Boolean(this.config.negated);
        const label = "Waiting [" + (this.config.negated || false) + "]:" + this.config.target?.selector;
        let numRetries = this.config.retries || 10;
        const waitTime = this.config.waitTime || 250;

        if (ConsentEngine.debugValues.debugLog) {
            console.time(label);
        }

        // Wait until the element is there (or, negated, gone), or the retries run out.
        while (Boolean(Tools.find(this.config).target) === negated && numRetries > 0) {
            numRetries--;
            await this.waitTimeout(waitTime);
        }

        if (ConsentEngine.debugValues.debugLog) {
            console.timeEnd(label);
        }
    }

    getNumSteps() {
        return 1;
    }
}

class NopAction extends Action {
    constructor(config, cmp) {
        super(config);
    }

    async execute(param) {
        //NOP
    }

    getNumSteps() {
        return 0;
    }
}

class ForEachAction extends Action {
    constructor(config, cmp) {
        super(config);

        if(this.config.action != null) {
            this.action = Action.createAction(this.config.action, cmp);
        } else {
            console.warn("Missing action on ForEach: ", this);
        }
    }

    async execute(param) {
        if(this.action != null) {
            let results = Tools.find(this.config, true);
            let oldBase = Tools.base;

            for (let result of results) {
                if (result.target != null) {
                    Tools.setBase(result.target);
                    await this.action.execute(param);
                }
            }

            Tools.setBase(oldBase);
        }
    }

    getNumSteps() {
        if(this.action != null) {
            return this.action.getNumSteps();
        }

        return 0;
    }
}

class HideAction extends Action {
    constructor(config, cmp) {
        super(config);
        this.cmp = cmp;
    }

    async execute(param) {
        if(ConsentEngine.debugValues.skipHideMethod) {
            return;
        }

        let self = this;
        let result = Tools.find(this.config);

        if (result.target != null) {
            this.cmp.hiddenTargets.push(result.target);

            if(this.config.hideFromDetection === true) {
                result.target.classList.add("ConsentOMatic-CMP-NoDetect");
            }

            if(ConsentEngine.generalSettings.hideInsteadOfPIP || this.config.forceHide === true) {
                result.target.classList.add("ConsentOMatic-CMP-Hider");
            } else {
                ConsentEngine.singleton.enablePip();
                result.target.classList.add("ConsentOMatic-CMP-PIP");
                
                if(typeof result.target.savedStyles === "undefined") {
                    result.target.savedStyles = result.target.getAttribute("style");
                }

                function setStyles() {
                    if(!result.target.matches(".ConsentOMatic-CMP-PIP")) {
                        return;
                    }

                    let preview = document.querySelector(".ConsentOMatic-Progres-Preview");
                    let scale = 0.25;
                    if(preview != null) {
                        let width = preview.offsetWidth - 4;
                        let height = preview.offsetHeight - 4;
    
                        let targetWidth = result.target.offsetWidth;
                        let targetHeight = result.target.offsetHeight;
    
                        if(result.target.offsetHeight === 0) {
                            result.target.style.setProperty("height", "100%", "important");
                            targetHeight = result.target.offsetHeight;
                        }

                        let widthScale = width / targetWidth;
                        let heightScale = height / targetHeight;
    
                        scale = Math.min(widthScale, heightScale);
                    }
    
                    result.target.style.setProperty("position", "fixed", "important");
                    result.target.style.setProperty("left", "initial","important");
                    result.target.style.setProperty("top","initial","important");
                    result.target.style.setProperty("right",  "0px", "important");
                    result.target.style.setProperty("bottom", "2px", "important");
                    result.target.style.setProperty("transform", "translateY(-4rem) scale("+scale+")", "important");
                    result.target.style.setProperty("transform-origin", "right bottom", "important");
                    result.target.style.setProperty("transition", "transform 0.15s ease-in-out", "important");
                    result.target.style.setProperty("contain", "paint", "important");
                    result.target.style.setProperty("border", "none", "important");
                    result.target.style.setProperty("box-shadow", "none", "important");
                    result.target.style.setProperty("z-index", "2147483647", "important");
                    result.target.style.setProperty("grid-column", "none", "important");
                    result.target.style.setProperty("grid-row", "none", "important");
                }

                setStyles();

                await new Promise((resolve)=>{
                    requestAnimationFrame(()=>{
                        resolve();
                    });
                });

                let entriesSeen = new Set();

                let observer = new ResizeObserver((entries)=>{
                    for(let entry of entries) {
                        if(!entriesSeen.has(entry.target)) {
                            entriesSeen.add(entry.target);
                        } else {
                            setStyles();
                        }
                    }
                });

                startObserver();

                function startObserver() {
                    entriesSeen.clear();
                    observer.observe(result.target);
                }

                this.cmp.observers.push(observer);

                let observer2 = new MutationObserver((mutations)=>{
                    setStyles();
                });

                this.cmp.observers.push(observer2);
                observer2.observe(result.target, {
                    attributes: true,
                    attributeFilter: ["style"]
                });
            }
        }
    }

    getNumSteps() {
        return 1;
    }
}

class SlideAction extends Action {
    constructor(config, cmp) {
        super(config);
        this.cmp = cmp;
    }

    async execute(param) {
        let result = Tools.find(this.config);

        let dragResult = Tools.find(this.config.dragTarget);

        if (result.target != null) {
            let targetBounds = result.target.getBoundingClientRect();
            let dragTargetBounds = dragResult.target.getBoundingClientRect();

            let yDiff = dragTargetBounds.top - targetBounds.top;
            let xDiff = dragTargetBounds.left - targetBounds.left;

            if (this.config.axis.toLowerCase() === "y") {
                xDiff = 0;
            }
            if (this.config.axis.toLowerCase() === "x") {
                yDiff = 0;
            }

            let screenX = window.screenX + targetBounds.left + targetBounds.width / 2.0;
            let screenY = window.screenY + targetBounds.top + targetBounds.height / 2.0;
            let clientX = targetBounds.left + targetBounds.width / 2.0;
            let clientY = targetBounds.top + targetBounds.height / 2.0;

            const mouse = (type, dx, dy) => {
                const event = document.createEvent("MouseEvents");
                event.initMouseEvent(type, true, true, window, 0, screenX + dx, screenY + dy, clientX + dx, clientY + dy,
                    false, false, false, false, 0, result.target);
                return event;
            };
            const mouseDown = mouse("mousedown", 0, 0);
            const mouseMove = mouse("mousemove", xDiff, yDiff);
            const mouseUp = mouse("mouseup", xDiff, yDiff);

            result.target.dispatchEvent(mouseDown);
            await this.waitTimeout(10);
            result.target.dispatchEvent(mouseMove);
            await this.waitTimeout(10);
            result.target.dispatchEvent(mouseUp);
            ConsentEngine.singleton.registerClick();
        }
    }

    getNumSteps() {
        return 1;
    }
}

class IfAllowAllAction extends BranchAction {
    test(consentTypes) {
        // Allows all unless some type is switched off.
        return !Object.values(consentTypes).includes(false);
    }
}

class IfAllowNoneAction extends BranchAction {
    test(consentTypes) {
        return !Object.values(consentTypes).includes(true);
    }
}

class RunRootedAction extends Action {
    constructor(config, cmp) {
        super(config);
        this.cmp = cmp;

        if(this.config.action != null) {
            this.action = Action.createAction(this.config.action, cmp);
        } else {
            console.warn("Missing action on RunRooted: ", this);
        }
    }

    async execute(params) {
        if(this.config.action != null) {

            //Save root
            let oldRoot = Tools.getBase();

            //Reset to null root
            if(this.config.ignoreOldRoot === true) {
                Tools.setBase(null);
            }

            //Find new root
            let result = Tools.find(this.config);

            if(result.target != null) {
                //Set new root
                Tools.setBase(result.target);
                
                //RUN
                await this.action.execute(params);
            }

            //Set old base back
            Tools.setBase(oldRoot);
        }
    }

    getNumSteps() {
        if(this.action != null) {
            return this.action.getNumSteps();
        }

        return 0;
    }
}

class RunMethodAction extends Action {
    constructor(config, cmp) {
        super(config);
        this.cmp = cmp;
    }

    async execute(params) {
        if(this.config.method == null) {
            console.warn("Missing option 'method' on RunMethodAction");
            return;
        }

        let methodName = this.config.method.toUpperCase();

        if(!this.cmp.hasMethod(methodName)) {
            console.warn("CMP does not have method ["+methodName+"]", this.cmp);
            return;
        }

        if(!this.cmp.isCustomMethod(methodName)) {
            console.warn("CMP method ["+methodName+"] is not a custom method!");
            return;
        }

        await this.cmp.runMethod(methodName, params);
    }

    getNumSteps() {
        if(this.cmp.hasMethod(this.config.method)) {
            return this.cmp.getNumStepsForMethod(this.config.method);
        }

        return 0;
    }
}