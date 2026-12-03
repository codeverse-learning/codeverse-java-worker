"use strict";

const LOADER_URL =
    "https://cjrtnc.leaningtech.com/5.0/loader.js";

let started = false;

function status(message) {
    self.postMessage({
        type: "STATUS",
        message
    });
}

async function runCompatibilityTest() {
    const startedAt = performance.now();
    const checks = [];

    try {
        status("Loading CheerpJ inside Web Worker...");

        importScripts(LOADER_URL);

        status("Initializing Java 21...");

        await cheerpjInit({
            version: 21,
            status: "none"
        });

        checks.push({
            name: "Worker runtime initialization",
            passed: true
        });

        status("Initializing Java library...");

        const java = await cheerpjRunLibrary("");

        const System = await java.java.lang.System;

        const version = String(
            await System.getProperty("java.version")
        );

        checks.push({
            name: "Java version",
            passed: version.startsWith("21"),
            value: version
        });

        status("Checking Java compiler...");

        const ToolProvider =
            await java.javax.tools.ToolProvider;

        const compiler =
            await ToolProvider.getSystemJavaCompiler();

        checks.push({
            name: "Java compiler availability",
            passed: compiler != null
        });

        status("Executing fixed Java calculation...");

        const MathClass = await java.java.lang.Math;

        const result = Number(
            await MathClass.abs(-150)
        );

        checks.push({
            name: "Java calculation",
            passed: result === 150,
            value: result
        });

        checks.push({
            name: "DOM isolation",
            passed:
                typeof document === "undefined" &&
                typeof window === "undefined"
        });

        self.postMessage({
            type: "TEST_RESULT",
            language: "java",
            success: checks.every(check => check.passed),
            checks,
            durationMs: Math.round(
                performance.now() - startedAt
            ),
            publicExecutionEnabled: false
        });

    } catch (error) {
        self.postMessage({
            type: "ERROR",
            error: String(
                error?.message || error
            ).slice(0, 2000)
        });
    }
}

self.addEventListener("message", event => {
    if (started) return;

    if (event.data?.type !== "RUN_COMPATIBILITY_TEST") {
        return;
    }

    started = true;

    runCompatibilityTest();
});

self.postMessage({
    type: "READY",
    language: "java",
    publicExecutionEnabled: false
});

// Fixed termination verification probe

self.addEventListener("message", event => {
    if (event.data?.type !== "TEST_TERMINATION") {
        return;
    }

    if (started) return;

    started = true;

    self.postMessage({
        type: "TERMINATION_TEST_STARTED"
    });

    while (true) {
        // Intentional infinite loop.
        // The parent must terminate this worker.
    }
});