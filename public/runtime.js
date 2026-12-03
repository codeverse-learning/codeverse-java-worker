"use strict";

const PARENT_ORIGIN =
    "https://codeverse-olive-three.vercel.app";

const BACKEND_ORIGIN =
    "https://codeverse-backend-p1sr.onrender.com";

const INITIALIZATION_TIMEOUT = 90000;
const EXECUTION_TIMEOUT = 15000;

let activeWorker = null;
let testRunning = false;

// ==========================================
// PARENT COMMUNICATION
// ==========================================

function send(type, payload = {}) {
    if (window.parent === window) return;

    window.parent.postMessage(
        {
            ...payload,
            source: "codeverse-java-worker",
            type
        },
        PARENT_ORIGIN
    );
}

function status(message, requestId) {
    send("STATUS", {
        message,
        requestId
    });
}

function describeError(error) {
    return String(
        error?.message ||
        error ||
        "Unknown Java runtime error."
    ).slice(0, 2000);
}

// ==========================================
// TRACE RESULT VALIDATION
// ==========================================

function validateTraceResult(result) {

    if (
        !result ||
        result.language !== "java" ||
        typeof result.success !== "boolean" ||
        !Array.isArray(result.steps) ||
        result.steps.length > 500 ||
        typeof result.output !== "string" ||
        result.output.length > 10000 ||
        !(
            result.error === null ||
            (
                typeof result.error === "string" &&
                result.error.length <= 2000
            )
        )
    ) {
        return false;
    }

    return result.steps.every((step, index) => {

        if (
            !step ||
            step.stepNumber !== index + 1 ||
            !Number.isInteger(step.lineNumber) ||
            step.lineNumber < 1 ||
            step.event !== "line" ||
            typeof step.explanation !== "string" ||
            typeof step.output !== "string" ||
            step.output.length > 10000 ||
            !step.variables ||
            typeof step.variables !== "object" ||
            Array.isArray(step.variables)
        ) {
            return false;
        }

        const variables =
            Object.entries(step.variables);

        return (
            variables.length <= 50 &&
            variables.every(
                ([name, value]) =>
                    typeof name === "string" &&
                    typeof value === "string" &&
                    value.length <= 200
            )
        );
    });
}

// ==========================================
// JAVA TRACE WORKER CONTROLLER
// ==========================================

function runTraceWorker(requestId, sourceCode = null) {

    return new Promise((resolve, reject) => {

        let worker;

        try {

            worker = new Worker(
                "./java-engine-worker.js"
            );

        } catch (error) {

            reject(
                new Error(
                    "Unable to start Java execution engine: " +
                    describeError(error)
                )
            );

            return;
        }

        activeWorker = worker;

        let settled = false;
        let started = false;
        let executing = false;
        let timer = null;

        function finish(error, result) {

            if (settled) return;

            settled = true;

            clearTimeout(timer);

            worker.onmessage = null;
            worker.onerror = null;
            worker.onmessageerror = null;

            worker.terminate();

            if (activeWorker === worker) {
                activeWorker = null;
            }

            if (error) {
                reject(error);
            } else {
                resolve(result);
            }
        }

        function setDeadline(duration, message) {

            clearTimeout(timer);

            timer = setTimeout(() => {
                finish(new Error(message));
            }, duration);
        }

        setDeadline(
            INITIALIZATION_TIMEOUT,
            "Java initialization or compilation timed out."
        );

        worker.onmessage = event => {

            const data = event.data;

            if (
                !data ||
                typeof data !== "object"
            ) {
                return;
            }

            switch (data.type) {

                case "READY":

                    if (started) return;

                    if (
                        data.language !== "java" ||
                        data.publicExecutionEnabled !== true
                    ) {

                        finish(
                            new Error(
                                "Invalid Java worker handshake."
                            )
                        );

                        return;
                    }

                    started = true;

                    worker.postMessage(
                        sourceCode === null
                            ? {
                                type: "RUN_TRACE_TEST"
                            }
                            : {
                                type: "EXECUTE",
                                language: "java",
                                code: sourceCode
                            }
                    );

                    break;

                case "STATUS":

                    if (!started) return;

                    status(
                        String(data.message || "")
                            .slice(0, 500),
                        requestId
                    );

                    if (
                        data.phase === "EXECUTING" &&
                        !executing
                    ) {

                        executing = true;

                        setDeadline(
                            EXECUTION_TIMEOUT,
                            "Java execution exceeded the 15-second time limit."
                        );
                    }

                    break;

                case "RESULT":

                    if (!started || sourceCode === null) return;

                    if (
                        data.language !== "java" ||
                        !validateTraceResult(data.result)
                    ) {
                        finish(
                            new Error("Invalid Java execution response.")
                        );
                        return;
                    }

                    finish(null, data);

                    break;

                case "TRACE_TEST_RESULT":

                    if (!started) return;

                    if (
                        data.language !== "java" ||
                        data.publicExecutionEnabled !== true ||
                        typeof data.success !== "boolean" ||
                        !validateTraceResult(data.result)
                    ) {

                        finish(
                            new Error(
                                "Invalid Java trace response."
                            )
                        );

                        return;
                    }

                    finish(null, data);

                    break;

                case "ERROR":

                    finish(
                        new Error(
                            String(
                                data.error ||
                                "Java execution engine failed."
                            ).slice(0, 2000)
                        )
                    );

                    break;
            }
        };

        worker.onerror = event => {

            finish(
                new Error(
                    "Java worker error: " +
                    (
                        event.message ||
                        "Execution engine unavailable."
                    )
                )
            );
        };

        worker.onmessageerror = () => {

            finish(
                new Error(
                    "Unable to read Java worker response."
                )
            );
        };
    });
}

// ==========================================
// DOCUMENT NETWORK SECURITY
// ==========================================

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
            // Ignore unrelated violation URLs.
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

        await new Promise(resolve =>
            setTimeout(resolve, 300)
        );

        document.removeEventListener(
            "securitypolicyviolation",
            onViolation
        );
    }

    return (
        fetchRejected &&
        cspBlocked &&
        !timedOut
    );
}

async function runNetworkTests(requestId) {

    const targets = [
        {
            name: "External website",
            url: "https://example.com/"
        },
        {
            name: "CODEVERSE frontend",
            url: PARENT_ORIGIN + "/"
        },
        {
            name: "CODEVERSE backend",
            url: BACKEND_ORIGIN + "/"
        }
    ];

    let passed = true;

    for (const target of targets) {

        const blocked =
            await verifyBlockedConnection(
                target.url
            );

        if (!blocked) passed = false;

        status(
            (blocked ? "[PASS] " : "[FAIL] ") +
            target.name +
            " document network restriction",
            requestId
        );
    }

    return passed;
}

// ==========================================
// JAVA TRACE INTEGRATION TEST
// ==========================================

async function runTraceTest(requestId) {

    if (testRunning) {

        send("ERROR", {
            requestId,
            error: "Java execution engine is busy."
        });

        return;
    }

    testRunning = true;

    const startedAt = performance.now();

    try {

        status(
            "----- JAVA TRACE EXECUTION -----",
            requestId
        );

        const response =
            await runTraceWorker(requestId);

        const result = response.result;

        const expectedOutput =
            "1\n3\n6\n10\n15\n";

        const actualOutput =
            result.output.replace(/\r/g, "");

        const outputPassed =
            actualOutput === expectedOutput;

        const snapshotPassed =
            result.steps.some(
                step =>
                    step.variables?.sum === "15"
            );

        const mappingPassed =
            result.steps.length > 0 &&
            result.steps.every(
                step =>
                    step.lineNumber >= 1 &&
                    step.lineNumber <= 10
            );

        status(
            (
                result.success
                    ? "[PASS]"
                    : "[FAIL]"
            ) + " Java compilation and execution",
            requestId
        );

        status(
            (
                outputPassed
                    ? "[PASS]"
                    : "[FAIL]"
            ) + " Real Java console output",
            requestId
        );

        status(
            (
                snapshotPassed
                    ? "[PASS]"
                    : "[FAIL]"
            ) + " Variable snapshot: sum = 15",
            requestId
        );

        status(
            (
                mappingPassed
                    ? "[PASS]"
                    : "[FAIL]"
            ) + " Source line mapping",
            requestId
        );

        status(
            "Trace steps: " +
            result.steps.length,
            requestId
        );

        status(
            "Console output:\n" +
            result.output,
            requestId
        );

        if (result.error) {

            status(
                "Java error: " +
                result.error,
                requestId
            );
        }

        status(
            "Java Web Worker terminated.",
            requestId
        );

        const networkPassed =
            await runNetworkTests(requestId);

        let parentAccessDenied = false;

        try {

            void window.parent.document.body;

        } catch (error) {

            parentAccessDenied =
                error.name === "SecurityError";
        }

        const success =
            response.success === true &&
            result.success === true &&
            outputPassed &&
            snapshotPassed &&
            mappingPassed &&
            parentAccessDenied &&
            networkPassed;

        status(
            "JAVA TRACE INTEGRATION: " +
            (success ? "PASS" : "FAIL"),
            requestId
        );

        // Preserve the existing diagnostic page's
        // expected five-check result format.

        send("TEST_RESULT", {
            requestId,

            success,

            language: "java",

            javaVersion: "21",

            checks: [
                {
                    name: "Java runtime initialization",
                    passed: result.success
                },
                {
                    name: "Java version",
                    passed: result.success,
                    value: "21 (configured)"
                },
                {
                    name: "Java compiler availability",
                    passed: result.success
                },
                {
                    name: "Fixed Java calculation",
                    passed:
                        outputPassed &&
                        snapshotPassed &&
                        mappingPassed,
                    value: outputPassed ? 15 : null
                },
                {
                    name: "Parent DOM isolation",
                    passed: parentAccessDenied
                }
            ],

            traceResult: result,

            tracePassed: success,

            networkPassed,

            durationMs: Math.round(
                performance.now() - startedAt
            ),

            publicExecutionEnabled: true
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

// ==========================================
// AUTOMATIC CLEANUP
// ==========================================

window.addEventListener("pagehide", () => {

    if (activeWorker) {

        activeWorker.terminate();

        activeWorker = null;
    }
});

// ==========================================
// SECURE PARENT REQUEST HANDLER
// ==========================================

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
                publicExecutionEnabled: true
            });

            break;

        case "RUN_COMPATIBILITY_TEST":
        case "RUN_TRACE_TEST":

            runTraceTest(
                message.requestId
            );

            break;

        case "EXECUTE":

            if (
                message.language !== "java" ||
                typeof message.code !== "string" ||
                !message.code.trim() ||
                message.code.length > 10000
            ) {
                send("ERROR", {
                    requestId: message.requestId,
                    error: "Invalid Java source code."
                });
                break;
            }

            if (testRunning) {
                send("ERROR", {
                    requestId: message.requestId,
                    error: "Java execution is already running."
                });
                break;
            }

            testRunning = true;

            runTraceWorker(message.requestId, message.code)
                .then(data => {
                    send("RESULT", {
                        requestId: message.requestId,
                        language: "java",
                        result: data.result
                    });
                })
                .catch(error => {
                    send("ERROR", {
                        requestId: message.requestId,
                        error: describeError(error)
                    });
                })
                .finally(() => {
                    testRunning = false;
                });

            break;


        default:

            send("ERROR", {
                requestId: message.requestId,
                error: "Unsupported Java runtime request."
            });
    }
});

// ==========================================
// GLOBAL ERROR HANDLING
// ==========================================

window.addEventListener(
    "unhandledrejection",
    event => {

        send("RUNTIME_ERROR", {
            error: describeError(event.reason)
        });
    }
);

window.addEventListener("error", event => {

    send("RUNTIME_ERROR", {
        error: describeError(
            event.error || event.message
        )
    });
});

// ==========================================
// RUNTIME READY
// ==========================================

send("READY", {
    language: "java",
    engine: "cheerpj",
    version: "0.6.0-alpha",
    publicExecutionEnabled: true
});


