"use strict";

const LOADER_URL =
    "https://cjrtnc.leaningtech.com/5.0/loader.js";

const MAX_CODE_LENGTH = 10000;

let started = false;
let runtimePromise = null;

// ==========================================
// COMMUNICATION
// ==========================================

function status(message, phase = "INITIALIZING") {
    self.postMessage({
        type: "STATUS",
        message,
        phase
    });
}

function sendError(error) {
    self.postMessage({
        type: "ERROR",
        error: String(
            error?.message ||
            error ||
            "Unknown Java execution error."
        ).slice(0, 2000)
    });
}

// ==========================================
// JAVA RUNTIME INITIALIZATION
// ==========================================

async function initializeRuntime() {

    if (!runtimePromise) {

        runtimePromise = (async () => {

            status(
                "Loading CheerpJ inside Web Worker..."
            );

            importScripts(LOADER_URL);

            status("Initializing Java 21...");

            await cheerpjInit({
                version: 21,
                status: "none"
            });

            status("Initializing Java library...");

            const java =
                await cheerpjRunLibrary("");

            if (!java) {
                throw new Error(
                    "Java runtime initialization failed."
                );
            }

            return java;

        })();
    }

    return runtimePromise;
}

// ==========================================
// JAVA COMPATIBILITY TEST
// ==========================================

async function runCompatibilityTest() {

    const startedAt = performance.now();
    const checks = [];

    try {

        const java =
            await initializeRuntime();

        checks.push({
            name: "Worker runtime initialization",
            passed: true
        });

        const System =
            await java.java.lang.System;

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

        const MathClass =
            await java.java.lang.Math;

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
            success: checks.every(
                check => check.passed
            ),
            checks,

            durationMs: Math.round(
                performance.now() - startedAt
            ),

            publicExecutionEnabled: true
        });

    } catch (error) {

        sendError(error);
    }
}

// ==========================================
// JAVA TRACE ENGINE
// ==========================================

async function executeUserCode(code) {

    try {

        if (
            typeof code !== "string" ||
            !code.trim() ||
            code.length > MAX_CODE_LENGTH
        ) {
            throw new Error(
                "Java source must contain 1 to 10,000 characters."
            );
        }

        const java = await initializeRuntime();

        status("Loading Java tracing engine...");

        importScripts("./java-trace-engine.js");

        const result =
            await self.CodeverseJavaTrace.execute(
                java,
                code,
                message => status(
                    message,
                    message === "Executing Java code..."
                        ? "EXECUTING"
                        : "COMPILING"
                )
            );

        if (
            !result ||
            result.language !== "java" ||
            typeof result.success !== "boolean" ||
            !Array.isArray(result.steps) ||
            result.steps.length > 500 ||
            typeof result.output !== "string" ||
            result.output.length > 10000
        ) {
            throw new Error("Invalid Java execution result.");
        }

        self.postMessage({
            type: "RESULT",
            language: "java",
            result
        });

    } catch (error) {
        sendError(error);
    }
}

async function executeTraceProbe() {

    const code = `
public class Main {
    public static void main(String[] args) {
        int sum = 0;

        for (int i = 1; i <= 5; i++) {
            sum += i;
            System.out.println(sum);
        }
    }
}
`.trim();

    try {

        if (code.length > MAX_CODE_LENGTH) {
            throw new Error(
                "Java source exceeds the maximum size."
            );
        }

        const java =
            await initializeRuntime();

        status("Loading Java tracing engine...");

        importScripts("./java-trace-engine.js");

        if (
            !self.CodeverseJavaTrace ||
            typeof self.CodeverseJavaTrace.execute
                !== "function"
        ) {
            throw new Error(
                "Java tracing engine is unavailable."
            );
        }

        const result =
            await self.CodeverseJavaTrace.execute(
                java,
                code,
                message => {

                    const phase =
                        message === "Executing Java code..."
                            ? "EXECUTING"
                            : "COMPILING";

                    status(message, phase);
                }
            );

        if (
            !result ||
            result.language !== "java" ||
            typeof result.success !== "boolean" ||
            !Array.isArray(result.steps) ||
            result.steps.length > 500 ||
            typeof result.output !== "string" ||
            result.output.length > 10000
        ) {
            throw new Error(
                "Invalid Java trace result."
            );
        }

        const expectedOutput =
            "1\n3\n6\n10\n15\n";

        const actualOutput =
            result.output.replace(/\r/g, "");

        const snapshotPassed =
            result.steps.some(
                step =>
                    step.variables?.sum === "15"
            );

        const probePassed =
            result.success === true &&
            actualOutput === expectedOutput &&
            snapshotPassed;

        self.postMessage({
            type: "TRACE_TEST_RESULT",
            language: "java",
            success: probePassed,
            result,
            publicExecutionEnabled: true
        });

    } catch (error) {

        sendError(error);
    }
}

// ==========================================
// TERMINATION PROBE
// ==========================================

function runTerminationProbe() {

    self.postMessage({
        type: "TERMINATION_TEST_STARTED"
    });

    while (true) {
        // Fixed probe controlled by the parent timeout.
    }
}

// ==========================================
// REQUEST HANDLER
// ==========================================

self.addEventListener("message", event => {

    const message = event.data;

    if (
        !message ||
        typeof message !== "object" ||
        started
    ) {
        return;
    }

    switch (message.type) {

        case "RUN_COMPATIBILITY_TEST":

            started = true;

            runCompatibilityTest();

            break;

        case "RUN_TRACE_TEST":

            started = true;

            executeTraceProbe();

            break;

        case "TEST_TERMINATION":

            started = true;

            runTerminationProbe();

            break;

        case "EXECUTE":

            if (message.language !== "java") {
                sendError(new Error("Invalid execution language."));
                break;
            }

            started = true;
            executeUserCode(message.code);

            break;


        default:

            sendError(
                new Error(
                    "Unsupported Java worker request."
                )
            );
    }
});

// ==========================================
// GLOBAL ERROR HANDLING
// ==========================================

self.addEventListener(
    "unhandledrejection",
    event => {
        sendError(event.reason);
    }
);

// ==========================================
// WORKER READY
// ==========================================

self.postMessage({
    type: "READY",
    language: "java",
    engine: "cheerpj",
    version: "0.5.0-alpha",
    publicExecutionEnabled: true
});


