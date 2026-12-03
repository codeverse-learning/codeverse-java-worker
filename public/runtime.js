"use strict";

const PARENT_ORIGIN =
    "https://codeverse-olive-three.vercel.app";

const BACKEND_ORIGIN =
    "https://codeverse-backend-p1sr.onrender.com";

const WORKER_TIMEOUT = 90000;
const TERMINATION_TIMEOUT = 3000;
const WORKER_STARTUP_TIMEOUT = 10000;

let testRunning = false;
let activeWorker = null;

// ==========================================
// PARENT COMMUNICATION
// ==========================================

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

    return String(
        error.message || error
    ).slice(0, 2000);
}

function status(message, requestId) {
    send("STATUS", {
        message,
        requestId
    });
}

// ==========================================
// JAVA WEB WORKER
// ==========================================

function runWorkerTest(requestId) {
    return new Promise((resolve, reject) => {

        let worker;

        try {
            worker = new Worker(
                "./java-engine-worker.js"
            );

        } catch (error) {
            reject(
                new Error(
                    "Unable to start Java Web Worker: " +
                    describeError(error)
                )
            );

            return;
        }

        activeWorker = worker;

        let settled = false;
        let started = false;

        const timer = setTimeout(() => {
            finish(
                new Error(
                    "Java Web Worker compatibility test timed out after 90 seconds."
                )
            );
        }, WORKER_TIMEOUT);

        function finish(error, result) {
            if (settled) return;

            settled = true;

            clearTimeout(timer);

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

        worker.onmessage = event => {

            const data = event.data;

            if (!data || typeof data !== "object") {
                return;
            }

            if (data.type === "READY" && !started) {

                if (
                    data.language !== "java" ||
                    data.publicExecutionEnabled !== false
                ) {
                    finish(
                        new Error(
                            "Unexpected Java worker handshake."
                        )
                    );

                    return;
                }

                started = true;

                worker.postMessage({
                    type: "RUN_COMPATIBILITY_TEST"
                });

            } else if (
                data.type === "STATUS" &&
                started
            ) {
                status(
                    String(data.message).slice(0, 500),
                    requestId
                );

            } else if (data.type === "ERROR") {

                finish(
                    new Error(
                        String(
                            data.error || "Java worker failed."
                        ).slice(0, 2000)
                    )
                );

            } else if (
                data.type === "TEST_RESULT" &&
                started
            ) {
                const names = [
                    "Worker runtime initialization",
                    "Java version",
                    "Java compiler availability",
                    "Java calculation",
                    "DOM isolation"
                ];

                if (
                    data.language !== "java" ||
                    data.publicExecutionEnabled !== false ||
                    !Array.isArray(data.checks) ||
                    data.checks.length !== names.length ||
                    !names.every(
                        (name, i) =>
                            data.checks[i]?.name === name &&
                            typeof data.checks[i].passed === "boolean"
                    )
                ) {
                    finish(
                        new Error(
                            "Invalid Java worker test result."
                        )
                    );

                    return;
                }

                finish(null, data);
            }
        };

        worker.onerror = event => {
            finish(
                new Error(
                    "Java Web Worker error: " +
                    (
                        event.message ||
                        "Runtime failed to load."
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
// FORCED WORKER TERMINATION TEST
// ==========================================

function testWorkerTermination(requestId) {
    return new Promise((resolve, reject) => {

        let worker;

        try {
            worker = new Worker(
                "./java-engine-worker.js"
            );

        } catch (error) {
            reject(
                new Error(
                    "Unable to start termination test worker: " +
                    describeError(error)
                )
            );

            return;
        }

        activeWorker = worker;

        let settled = false;
        let ready = false;
        let started = false;
        let timer = null;

        const startupTimer = setTimeout(() => {
            finish(
                new Error(
                    "Termination test worker failed to start."
                )
            );
        }, WORKER_STARTUP_TIMEOUT);

        function finish(error, result) {
            if (settled) return;

            settled = true;

            clearTimeout(startupTimer);
            clearTimeout(timer);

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

        worker.onmessage = event => {

            const data = event.data;

            if (!data || typeof data !== "object") {
                return;
            }

            if (
                data.type === "READY" &&
                !ready
            ) {
                if (
                    data.language !== "java" ||
                    data.publicExecutionEnabled !== false
                ) {
                    finish(
                        new Error(
                            "Invalid termination worker handshake."
                        )
                    );

                    return;
                }

                ready = true;

                worker.postMessage({
                    type: "TEST_TERMINATION"
                });

                return;
            }

            if (
                data.type === "TERMINATION_TEST_STARTED" &&
                ready &&
                !started
            ) {
                started = true;

                clearTimeout(startupTimer);

                status(
                    "Infinite loop probe started.",
                    requestId
                );

                const startedAt = performance.now();

                timer = setTimeout(() => {

                    const duration = Math.round(
                        performance.now() - startedAt
                    );

                    finish(null, {
                        passed: true,
                        durationMs: duration
                    });

                }, TERMINATION_TIMEOUT);

                return;
            }

            if (data.type === "ERROR") {
                finish(
                    new Error(
                        String(
                            data.error ||
                            "Termination test failed."
                        ).slice(0, 2000)
                    )
                );
            }
        };

        worker.onerror = event => {
            finish(
                new Error(
                    event.message ||
                    "Termination test worker failed."
                )
            );
        };

        worker.onmessageerror = () => {
            finish(
                new Error(
                    "Invalid termination test response."
                )
            );
        };
    });
}

// ==========================================
// AUTOMATIC WORKER CLEANUP
// ==========================================

window.addEventListener("pagehide", () => {
    if (activeWorker) {
        activeWorker.terminate();
        activeWorker = null;
    }
});

// ==========================================
// NETWORK SECURITY VERIFICATION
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

// ==========================================
// NETWORK SECURITY TESTS
// ==========================================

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

// ==========================================
// JAVA COMPATIBILITY TEST
// ==========================================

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

        // ----------------------------------
        // JAVA WEB WORKER COMPATIBILITY
        // ----------------------------------

        const result =
            await runWorkerTest(requestId);

        const workerChecks = result.checks;

        const javaVersion = String(
            workerChecks[1].value || ""
        );

        checks.push(
            {
                name: "Java runtime initialization",
                passed: workerChecks[0].passed
            },
            {
                name: "Java version",
                passed:
                    workerChecks[1].passed &&
                    javaVersion.startsWith("21"),

                value: javaVersion
            },
            {
                name: "Java compiler availability",
                passed: workerChecks[2].passed
            },
            {
                name: "Fixed Java calculation",
                passed:
                    workerChecks[3].passed &&
                    workerChecks[3].value === 150,

                value: workerChecks[3].value
            }
        );

        status(
            (
                workerChecks[4].passed
                    ? "[PASS]"
                    : "[FAIL]"
            ) + " Web Worker DOM isolation",
            requestId
        );

        status(
            "Java Web Worker terminated after compatibility test.",
            requestId
        );

        // ----------------------------------
        // PARENT DOM ISOLATION
        // ----------------------------------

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

        // ----------------------------------
        // FORCED WORKER TERMINATION
        // ----------------------------------

        status(
            "----- WORKER TERMINATION TEST -----",
            requestId
        );

        const terminationResult =
            await testWorkerTermination(requestId);

        status(
            "[PASS] Worker termination invoked after " +
            terminationResult.durationMs +
            " ms.",
            requestId
        );

        // ----------------------------------
        // NETWORK SECURITY
        // ----------------------------------

        const networkPassed =
            await runNetworkTests(requestId);

        // ----------------------------------
        // FINAL RESULT
        // ----------------------------------

        const compatibilityPassed =
            checks.every(check => check.passed) &&
            workerChecks[4].passed &&
            result.success === true;

        const terminationPassed =
            terminationResult.passed === true;

        const success =
            compatibilityPassed &&
            terminationPassed &&
            networkPassed;

        send("TEST_RESULT", {
            requestId,
            success,
            language: "java",
            javaVersion,
            checks,
            networkPassed,

            terminationPassed,

            terminationDurationMs:
                terminationResult.durationMs,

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

// ==========================================
// SECURE PARENT COMMUNICATION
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
                publicExecutionEnabled: false
            });

            break;

        case "RUN_COMPATIBILITY_TEST":

            runCompatibilityTest(
                message.requestId
            );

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
    version: "0.4.0-alpha",
    publicExecutionEnabled: false
});