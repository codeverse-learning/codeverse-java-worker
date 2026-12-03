
"use strict";

const PARENT_ORIGIN =
    "https://codeverse-olive-three.vercel.app";

const BACKEND_ORIGIN =
    "https://codeverse-backend-p1sr.onrender.com";

const CHEERPJ_LOADER =
    "https://cjrtnc.leaningtech.com/5.0/loader.js";

const JAVA_VERSION = 21;

let runtimePromise = null;
let testRunning = false;

function send(type, payload = {}) {
    if (window.parent === window) {
        return;
    }

    window.parent.postMessage(
        {
            ...payload,
            source: "codeverse-java-worker",
            type
        },
        PARENT_ORIGIN
    );
}

function describeError(error) {
    if (error === null) {
        return "Java runtime returned a null error.";
    }

    if (error === undefined) {
        return "Unknown Java runtime error.";
    }

    return String(error.message || error).slice(0, 2000);
}

function status(message, requestId) {
    send("STATUS", {
        message,
        requestId
    });
}

function loadCheerpJ() {
    return new Promise((resolve, reject) => {
        if (typeof window.cheerpjInit === "function") {
            resolve();
            return;
        }

        const script = document.createElement("script");

        script.src = CHEERPJ_LOADER;
        script.async = true;
        script.referrerPolicy = "no-referrer";

        script.onload = () => resolve();

        script.onerror = () => {
            script.remove();

            reject(
                new Error("Unable to load the Java runtime.")
            );
        };

        document.head.appendChild(script);
    });
}

async function initializeRuntime(requestId) {
    if (!runtimePromise) {
        runtimePromise = (async () => {
            status(
                "Loading CheerpJ runtime...",
                requestId
            );

            await loadCheerpJ();

            status(
                "Initializing Java 21...",
                requestId
            );

            await window.cheerpjInit({
                version: JAVA_VERSION,
                status: "none"
            });

            status(
                "Initializing Java library...",
                requestId
            );

            const java =
                await window.cheerpjRunLibrary("");

            if (!java) {
                throw new Error(
                    "Java library initialization failed."
                );
            }

            return java;
        })();
    }

    return runtimePromise;
}

async function verifyBlockedConnection(url) {
    const targetOrigin = new URL(url).origin;

    let cspBlocked = false;
    let fetchRejected = false;
    let timedOut = false;

    const controller = new AbortController();

    function onViolation(event) {
        if (
            event.effectiveDirective !== "connect-src" ||
            event.disposition !== "enforce"
        ) {
            return;
        }

        try {
            const blockedOrigin =
                new URL(event.blockedURI).origin;

            if (blockedOrigin === targetOrigin) {
                cspBlocked = true;
            }
        } catch {
            // Ignore unrelated or invalid violation URLs.
        }
    }

    document.addEventListener(
        "securitypolicyviolation",
        onViolation
    );

    const timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
    }, 5000);

    try {
        await fetch(url, {
            method: "GET",
            mode: "no-cors",
            credentials: "omit",
            cache: "no-store",
            redirect: "follow",
            referrerPolicy: "no-referrer",
            signal: controller.signal
        });

    } catch {
        fetchRejected = true;

    } finally {
        clearTimeout(timer);

        // Allow queued CSP violation events to arrive.
        await new Promise(resolve =>
            setTimeout(resolve, 300)
        );

        document.removeEventListener(
            "securitypolicyviolation",
            onViolation
        );
    }

    return {
        passed:
            fetchRejected &&
            cspBlocked &&
            !timedOut,

        fetchRejected,
        cspBlocked,
        timedOut
    };
}

async function runNetworkTests(requestId) {
    const targets = [
        {
            name: "External website connection",
            url: "https://example.com/"
        },
        {
            name: "CODEVERSE frontend connection",
            url: PARENT_ORIGIN + "/"
        },
        {
            name: "CODEVERSE backend connection",
            url: BACKEND_ORIGIN + "/"
        }
    ];

    let allPassed = true;

    status(
        "----- NETWORK SECURITY TESTS -----",
        requestId
    );

    for (const target of targets) {
        status(
            "Testing: " + target.name,
            requestId
        );

        const result =
            await verifyBlockedConnection(target.url);

        if (result.passed) {
            status(
                "[PASS] " +
                target.name +
                " blocked by enforced CSP.",
                requestId
            );
        } else {
            allPassed = false;

            status(
                "[FAIL] " +
                target.name +
                " blocking could not be verified.",
                requestId
            );
        }
    }

    status(
        "NETWORK SECURITY TESTS: " +
        (allPassed ? "PASS" : "FAIL"),
        requestId
    );

    return allPassed;
}

async function runCompatibilityTest(requestId) {
    if (testRunning) {
        send("ERROR", {
            requestId,
            error: "Java runtime is currently busy."
        });

        return;
    }

    testRunning = true;

    const startedAt = performance.now();
    const checks = [];

    try {
        const java = await initializeRuntime(requestId);

        checks.push({
            name: "Java runtime initialization",
            passed: true
        });

        status(
            "Checking Java version...",
            requestId
        );

        const System = await java.java.lang.System;

        const javaVersion = String(
            await System.getProperty("java.version")
        );

        checks.push({
            name: "Java version",
            passed: javaVersion.startsWith("21"),
            value: javaVersion
        });

        status(
            "Checking Java compiler...",
            requestId
        );

        const ToolProvider =
            await java.javax.tools.ToolProvider;

        const compiler =
            await ToolProvider.getSystemJavaCompiler();

        checks.push({
            name: "Java compiler availability",
            passed:
                compiler !== null &&
                compiler !== undefined
        });

        status(
            "Executing fixed Java calculation...",
            requestId
        );

        const MathClass = await java.java.lang.Math;

        const calculation = Number(
            await MathClass.abs(-150)
        );

        checks.push({
            name: "Fixed Java calculation",
            passed: calculation === 150,
            value: calculation
        });

        let parentAccessDenied = false;

        try {
            void window.parent.document.body;
        } catch (error) {
            parentAccessDenied =
                error.name === "SecurityError";
        }

        checks.push({
            name: "Parent DOM isolation",
            passed: parentAccessDenied
        });

        const networkPassed =
            await runNetworkTests(requestId);

        const compatibilityPassed =
            checks.every(check => check.passed);

        const success =
            compatibilityPassed && networkPassed;

        send("TEST_RESULT", {
            requestId,
            success,
            language: "java",
            javaVersion,
            checks,
            networkPassed,
            durationMs: Math.round(
                performance.now() - startedAt
            ),
            publicExecutionEnabled: false
        });

    } catch (error) {
        send("ERROR", {
            requestId,
            error: describeError(error)
        });

    } finally {
        testRunning = false;
    }
}

window.addEventListener("message", event => {
    if (
        event.origin !== PARENT_ORIGIN ||
        event.source !== window.parent ||
        window.parent === window
    ) {
        return;
    }

    const message = event.data;

    if (
        !message ||
        typeof message !== "object" ||
        typeof message.requestId !== "string" ||
        !message.requestId.trim() ||
        message.requestId.length > 100
    ) {
        return;
    }

    switch (message.type) {
        case "PING":
            send("PONG", {
                requestId: message.requestId,
                language: "java",
                publicExecutionEnabled: false
            });

            break;

        case "RUN_COMPATIBILITY_TEST":
            runCompatibilityTest(message.requestId);
            break;

        case "EXECUTE":
            send("ERROR", {
                requestId: message.requestId,
                error:
                    "Public Java execution is currently disabled."
            });

            break;

        default:
            send("ERROR", {
                requestId: message.requestId,
                error: "Unsupported runtime request."
            });
    }
});

window.addEventListener("unhandledrejection", event => {
    send("RUNTIME_ERROR", {
        error: describeError(event.reason)
    });
});

window.addEventListener("error", event => {
    send("RUNTIME_ERROR", {
        error: describeError(
            event.error || event.message
        )
    });
});

send("READY", {
    language: "java",
    engine: "cheerpj",
    version: "0.2.0-alpha",
    publicExecutionEnabled: false
});
