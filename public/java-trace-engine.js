"use strict";

self.CodeverseJavaTrace = (() => {

    const MAX_CODE_LENGTH = 10000;

    const INSTRUMENTER = String.raw`
import java.net.URI;
import java.nio.file.*;
import java.util.*;
import javax.tools.*;
import com.sun.source.tree.*;
import com.sun.source.util.*;

public class AutoProbe {

    static final Set<String> ALLOWED_TYPES = Set.of(
        "void", "boolean", "byte", "short",
        "int", "long", "float", "double",
        "char", "String", "String[]",
        "boolean[]", "byte[]", "short[]",
        "int[]", "long[]", "float[]",
        "double[]", "char[]"
    );

    static final Set<String> ALLOWED_CALLS = Set.of(
        "System.out.println",
        "System.out.print",
        "Math.abs",
        "Math.min",
        "Math.max",
        "Math.sqrt",
        "Math.pow",
        "Math.round",
        "Math.floor",
        "Math.ceil"
    );

    static final Set<String> ALLOWED_KINDS = Set.of(
        "BLOCK", "VARIABLE",
        "EXPRESSION_STATEMENT",
        "RETURN", "IF",
        "FOR_LOOP", "WHILE_LOOP", "DO_WHILE_LOOP",
        "IDENTIFIER", "PRIMITIVE_TYPE", "ARRAY_TYPE",
        "PARENTHESIZED", "ASSIGNMENT",
        "PLUS_ASSIGNMENT", "MINUS_ASSIGNMENT",
        "MULTIPLY_ASSIGNMENT", "DIVIDE_ASSIGNMENT",
        "REMAINDER_ASSIGNMENT",
        "PLUS", "MINUS", "MULTIPLY",
        "DIVIDE", "REMAINDER",
        "UNARY_PLUS", "UNARY_MINUS",
        "PREFIX_INCREMENT", "PREFIX_DECREMENT",
        "POSTFIX_INCREMENT", "POSTFIX_DECREMENT",
        "EQUAL_TO", "NOT_EQUAL_TO",
        "LESS_THAN", "LESS_THAN_EQUAL",
        "GREATER_THAN", "GREATER_THAN_EQUAL",
        "CONDITIONAL_AND", "CONDITIONAL_OR",
        "LOGICAL_COMPLEMENT",
        "INT_LITERAL", "LONG_LITERAL",
        "FLOAT_LITERAL", "DOUBLE_LITERAL",
        "BOOLEAN_LITERAL", "CHAR_LITERAL",
        "STRING_LITERAL", "NULL_LITERAL",
        "ARRAY_ACCESS", "NEW_ARRAY",
        "MEMBER_SELECT", "METHOD_INVOCATION",
        "CONDITIONAL_EXPRESSION", "TYPE_CAST",
        "MODIFIERS"
    );

    static void reject(String message) {
        throw new IllegalArgumentException(
            "Java Beta restriction: " + message
        );
    }

    static void checkName(String name) {
        if (
            !name.matches("[A-Za-z][A-Za-z0-9_]*") ||
            Set.of(
                "System", "Math", "String",
                "Main", "TraceEntry", "AutoProbe"
            ).contains(name)
        ) {
            reject("Unsupported identifier: " + name);
        }
    }

    static void checkType(Tree type) {
        if (
            type == null ||
            !ALLOWED_TYPES.contains(type.toString())
        ) {
            reject("Unsupported type: " + type);
        }
    }

    static void validateProgram(
        CompilationUnitTree unit,
        ClassTree cls
    ) {

        if (!unit.getImports().isEmpty()) {
            reject("Imports are not supported.");
        }

        if (
            cls.getKind() != Tree.Kind.CLASS ||
            cls.getExtendsClause() != null ||
            !cls.getImplementsClause().isEmpty() ||
            !cls.getPermitsClause().isEmpty() ||
            !cls.getTypeParameters().isEmpty() ||
            !cls.getModifiers().getAnnotations().isEmpty()
        ) {
            reject("Only a simple Main class is supported.");
        }

        if (
            !Set.of(
                javax.lang.model.element.Modifier.PUBLIC,
                javax.lang.model.element.Modifier.FINAL
            ).containsAll(cls.getModifiers().getFlags())
        ) {
            reject("Unsupported class modifiers.");
        }

        Set<String> methods = new HashSet<>();
        Set<String> variables = new HashSet<>();

        boolean mainFound = false;

        for (Tree member : cls.getMembers()) {

            if (!(member instanceof MethodTree)) {
                reject("Only static methods are supported.");
            }

            MethodTree m = (MethodTree) member;

            String name = m.getName().toString();

            checkName(name);
            checkType(m.getReturnType());

            if (
                m.getBody() == null ||
                !m.getTypeParameters().isEmpty() ||
                !m.getThrows().isEmpty() ||
                m.getReceiverParameter() != null ||
                !m.getModifiers().getAnnotations().isEmpty() ||
                !m.getModifiers().getFlags().contains(
                    javax.lang.model.element.Modifier.STATIC
                )
            ) {
                reject("Unsupported method declaration.");
            }

            if (
                !Set.of(
                    javax.lang.model.element.Modifier.PUBLIC,
                    javax.lang.model.element.Modifier.PRIVATE,
                    javax.lang.model.element.Modifier.STATIC,
                    javax.lang.model.element.Modifier.FINAL
                ).containsAll(m.getModifiers().getFlags())
            ) {
                reject("Unsupported method modifiers.");
            }

            methods.add(name);

            if (
                name.equals("main") &&
                m.getReturnType().toString().equals("void") &&
                m.getParameters().size() == 1 &&
                m.getParameters().get(0)
                    .getType().toString().equals("String[]") &&
                m.getModifiers().getFlags().contains(
                    javax.lang.model.element.Modifier.PUBLIC
                )
            ) {
                mainFound = true;
            }

            for (VariableTree p : m.getParameters()) {
                checkName(p.getName().toString());
                checkType(p.getType());
                variables.add(p.getName().toString());
            }

            new TreeScanner<Void, Void>() {

                @Override
                public Void visitVariable(
                    VariableTree node,
                    Void unused
                ) {
                    checkName(node.getName().toString());
                    checkType(node.getType());
                    variables.add(node.getName().toString());

                    return super.visitVariable(node, unused);
                }

            }.scan(m.getBody(), null);
        }

        if (!mainFound) {
            reject("Use public static void main(String[] args).");
        }

        for (Tree member : cls.getMembers()) {

            MethodTree m = (MethodTree) member;

            new TreeScanner<Void, Void>() {

                @Override
                public Void scan(Tree node, Void unused) {

                    if (
                        node != null &&
                        !ALLOWED_KINDS.contains(
                            node.getKind().name()
                        )
                    ) {
                        reject(
                            "Unsupported syntax: " +
                            node.getKind()
                        );
                    }

                    return super.scan(node, unused);
                }

                @Override
                public Void visitModifiers(
                    ModifiersTree node,
                    Void unused
                ) {
                    if (
                        !node.getAnnotations().isEmpty() ||
                        !Set.of(
                            javax.lang.model.element.Modifier.FINAL
                        ).containsAll(node.getFlags())
                    ) {
                        reject("Unsupported variable modifiers.");
                    }

                    return null;
                }

                @Override
                public Void visitIdentifier(
                    IdentifierTree node,
                    Void unused
                ) {

                    String name = node.getName().toString();

                    if (m.getParameters().stream().anyMatch(p ->
                        p.getName().contentEquals(name) &&
                        Set.of("String", "String[]")
                            .contains(p.getType().toString())
                    )) {
                        reject("String parameter access is restricted in Java Beta.");
                    }

                    if (
                        !variables.contains(name) &&
                        !name.equals("String")
                    ) {
                        reject("Unsupported reference: " + name);
                    }

                    return null;
                }

                @Override
                public Void visitMethodInvocation(
                    MethodInvocationTree node,
                    Void unused
                ) {

                    if (!node.getTypeArguments().isEmpty()) {
                        reject("Generic method calls are unsupported.");
                    }

                    ExpressionTree target =
                        node.getMethodSelect();

                    boolean allowed = false;

                    if (
                        !allowed &&
                        target instanceof MemberSelectTree
                    ) {
                        allowed = ALLOWED_CALLS.contains(
                            target.toString()
                        );
                    }

                    if (!allowed) {
                        reject(
                            "Unsupported method call: " + target
                        );
                    }

                    scan(node.getArguments(), unused);

                    return null;
                }

                @Override
                public Void visitMemberSelect(
                    MemberSelectTree node,
                    Void unused
                ) {

                    if (
                        !node.getIdentifier()
                            .contentEquals("length")
                    ) {
                        reject(
                            "Unsupported member access: " + node
                        );
                    }

                    scan(node.getExpression(), unused);

                    return null;
                }

                @Override
                public Void visitNewArray(
                    NewArrayTree node,
                    Void unused
                ) {

                    if (node.getType() != null) {
                        checkType(node.getType());
                    }

                    if (node.getDimensions().size() > 1) {
                        reject(
                            "Multidimensional arrays are unsupported."
                        );
                    }

                    for (
                        ExpressionTree dimension :
                        node.getDimensions()
                    ) {

                        if (
                            !(dimension instanceof LiteralTree lit) ||
                            !(lit.getValue() instanceof Integer size) ||
                            size < 0 ||
                            size > 1000
                        ) {
                            reject(
                                "Array size must be a constant from 0 to 1000."
                            );
                        }
                    }

                    if (
                        node.getInitializers() != null &&
                        node.getInitializers().size() > 1000
                    ) {
                        reject("Array initializer is too large.");
                    }

                    return super.visitNewArray(node, unused);
                }

                @Override
                public Void visitBinary(
                    BinaryTree node,
                    Void unused
                ) {
                    if (node.getKind() == Tree.Kind.PLUS) {
                        rejectStringAddition();
                    }

                    return super.visitBinary(node, unused);
                }

                @Override
                public Void visitCompoundAssignment(
                    CompoundAssignmentTree node,
                    Void unused
                ) {
                    if (node.getKind() == Tree.Kind.PLUS_ASSIGNMENT) {
                        rejectStringAddition();
                    }

                    return super.visitCompoundAssignment(node, unused);
                }

                private void rejectStringAddition() {

                    final boolean[] containsStrings = {false};

                    new TreeScanner<Void, Void>() {

                        @Override
                        public Void visitVariable(
                            VariableTree node,
                            Void unused
                        ) {
                            String type = node.getType().toString();

                            if (
                                type.equals("String") ||
                                type.equals("String[]")
                            ) {
                                containsStrings[0] = true;
                            }

                            return super.visitVariable(node, unused);
                        }

                        @Override
                        public Void visitLiteral(
                            LiteralTree node,
                            Void unused
                        ) {
                            if (node.getValue() instanceof String) {
                                containsStrings[0] = true;
                            }

                            return null;
                        }

                    }.scan(m.getBody(), null);

                    if (containsStrings[0]) {
                        reject(
                            "Addition in programs containing strings " +
                            "is temporarily restricted in Java Beta."
                        );
                    }
                }

                @Override
                public Void visitLiteral(
                    LiteralTree node,
                    Void unused
                ) {

                    if (
                        node.getValue() instanceof String s &&
                        s.length() > 1000
                    ) {
                        reject("String literal is too long.");
                    }

                    return null;
                }

            }.scan(m.getBody(), null);
        }
    }

    public static String instrument() throws Exception {
        return transform(
            Files.readString(Path.of("/str/Main.java"))
        );
    }

    public static String transform(String source)
            throws Exception {

        JavaCompiler compiler =
            ToolProvider.getSystemJavaCompiler();

        DiagnosticCollector<JavaFileObject> diagnostics =
            new DiagnosticCollector<>();

        JavaFileObject file = new SimpleJavaFileObject(
            URI.create("string:///Main.java"),
            JavaFileObject.Kind.SOURCE
        ) {
            public CharSequence getCharContent(
                boolean ignore
            ) {
                return source;
            }
        };

        TreeMap<Integer, String> edits = new TreeMap<>();

        try (
            StandardJavaFileManager manager =
                compiler.getStandardFileManager(
                    diagnostics, null, null
                )
        ) {

            JavacTask task = (JavacTask) compiler.getTask(
                null,
                manager,
                diagnostics,
                List.of("-proc:none"),
                null,
                List.of(file)
            );

            SourcePositions pos =
                Trees.instance(task).getSourcePositions();

            for (CompilationUnitTree unit : task.parse()) {

                if (
                    unit.getPackageName() != null ||
                    unit.getTypeDecls().size() != 1 ||
                    !(unit.getTypeDecls().get(0)
                        instanceof ClassTree cls) ||
                    !cls.getSimpleName().contentEquals("Main")
                ) {
                    throw new IllegalArgumentException(
                        "Use a single Main class without a package."
                    );
                }

                validateProgram(unit, cls);

                class Walker {

                    void record(
                        Tree node,
                        int offset,
                        List<String> vars
                    ) {

                        long line = unit.getLineMap()
                            .getLineNumber(
                                pos.getStartPosition(unit, node)
                            );

                        StringBuilder call =
                            new StringBuilder(
                                "\n__CV.record(" + line
                            );

                        int count = 0;

                        for (String v : vars) {

                            if (count++ >= 50) break;

                            call.append(", \"")
                                .append(v)
                                .append("\", __CV.value(")
                                .append(v)
                                .append(")");
                        }

                        edits.merge(
                            offset,
                            call.append(");\n").toString(),
                            String::concat
                        );
                    }

                    void body(
                        StatementTree st,
                        List<String> vars,
                        Tree loop
                    ) {

                        if (!(st instanceof BlockTree b)) {
                            throw new IllegalArgumentException(
                                "Use braces for control statements."
                            );
                        }

                        if (loop != null) {
                            record(
                                loop,
                                (int) pos.getStartPosition(
                                    unit, b
                                ) + 1,
                                vars
                            );
                        }

                        block(b, vars);
                    }

                    void branch(
                        IfTree t,
                        List<String> vars
                    ) {

                        body(
                            t.getThenStatement(),
                            vars,
                            null
                        );

                        if (
                            t.getElseStatement()
                                instanceof IfTree nested
                        ) {
                            branch(nested, vars);

                        } else if (
                            t.getElseStatement() != null
                        ) {
                            body(
                                t.getElseStatement(),
                                vars,
                                null
                            );
                        }
                    }

                    void block(
                        BlockTree block,
                        List<String> inherited
                    ) {

                        List<String> vars =
                            new ArrayList<>(inherited);

                        for (
                            StatementTree st :
                            block.getStatements()
                        ) {

                            if (
                                st instanceof ForLoopTree loop
                            ) {

                                List<String> nested =
                                    new ArrayList<>(vars);

                                for (
                                    StatementTree init :
                                    loop.getInitializer()
                                ) {

                                    if (
                                        init instanceof
                                            VariableTree v &&
                                        v.getInitializer() != null
                                    ) {

                                        nested.add(
                                            v.getName().toString()
                                        );

                                    } else if (
                                        !(init instanceof
                                            ExpressionStatementTree)
                                    ) {
                                        throw new
                                            IllegalArgumentException(
                                                "Unsupported initializer."
                                            );
                                    }
                                }

                                body(
                                    loop.getStatement(),
                                    nested,
                                    loop
                                );

                                continue;
                            }

                            if (
                                st instanceof WhileLoopTree loop
                            ) {
                                body(
                                    loop.getStatement(),
                                    vars,
                                    loop
                                );
                                continue;
                            }

                            if (
                                st instanceof DoWhileLoopTree loop
                            ) {
                                body(
                                    loop.getStatement(),
                                    vars,
                                    loop
                                );
                                continue;
                            }

                            if (st instanceof IfTree t) {
                                branch(t, vars);
                                continue;
                            }

                            if (st instanceof BlockTree b) {
                                block(b, vars);
                                continue;
                            }

                            if (st instanceof ReturnTree) {

                                record(
                                    st,
                                    (int) pos.getStartPosition(
                                        unit, st
                                    ),
                                    vars
                                );

                                continue;
                            }

                            if (st instanceof VariableTree v) {

                                if (
                                    v.getInitializer() == null
                                ) {
                                    throw new
                                        IllegalArgumentException(
                                            "Initialize variables before use."
                                        );
                                }

                                vars.add(
                                    v.getName().toString()
                                );

                            } else if (
                                !(st instanceof
                                    ExpressionStatementTree)
                            ) {

                                throw new
                                    IllegalArgumentException(
                                        "Unsupported statement: " +
                                        st.getKind()
                                    );
                            }

                            record(
                                st,
                                (int) pos.getEndPosition(
                                    unit, st
                                ),
                                vars
                            );
                        }
                    }
                }

                for (Tree member : cls.getMembers()) {

                    if (
                        !(member instanceof MethodTree m) ||
                        m.getBody() == null ||
                        m.getReturnType() == null
                    ) {

                        throw new IllegalArgumentException(
                            "This Java Beta supports methods only."
                        );
                    }

                    List<String> vars = new ArrayList<>();

                    for (
                        VariableTree v : m.getParameters()
                    ) {
                        vars.add(v.getName().toString());
                    }

                    Walker w = new Walker();

                    w.record(
                        m,
                        (int) pos.getStartPosition(
                            unit, m.getBody()
                        ) + 1,
                        vars
                    );

                    w.block(m.getBody(), vars);
                }
            }

            for (
                Diagnostic<?> d :
                diagnostics.getDiagnostics()
            ) {

                if (
                    d.getKind() == Diagnostic.Kind.ERROR
                ) {

                    throw new IllegalArgumentException(
                        d.getMessage(Locale.ROOT)
                    );
                }
            }
        }

        StringBuilder out = new StringBuilder(source);

        for (var e : edits.descendingMap().entrySet()) {
            out.insert(e.getKey(), e.getValue());
        }

        return out.toString();
    }
}
`;

    const TRACE_RUNTIME = String.raw`
class __CV {

    static final int MAX_STEPS = 500;
    static final int MAX_OUTPUT = 10000;

    static final java.io.ByteArrayOutputStream buffer =
        new java.io.ByteArrayOutputStream() {

            @Override
            public synchronized void write(int b) {

                if (count >= MAX_OUTPUT) {
                    throw new IllegalStateException(
                        "Maximum output size exceeded."
                    );
                }

                super.write(b);
            }

            @Override
            public synchronized void write(
                byte[] b,
                int off,
                int len
            ) {

                if (len > MAX_OUTPUT - count) {
                    throw new IllegalStateException(
                        "Maximum output size exceeded."
                    );
                }

                super.write(b, off, len);
            }
        };

    static final StringBuilder trace =
        new StringBuilder();

    static int steps = 0;

    static String q(String s) {

        StringBuilder result = new StringBuilder("\"");

        for (int i = 0; i < s.length(); i++) {

            char c = s.charAt(i);

            switch (c) {

                case '"':
                    result.append("\\\"");
                    break;

                case '\\':
                    result.append("\\\\");
                    break;

                case '\n':
                    result.append("\\n");
                    break;

                case '\r':
                    result.append("\\r");
                    break;

                case '\t':
                    result.append("\\t");
                    break;

                default:

                    if (c < 32) {

                        result.append(
                            String.format(
                                "\\u%04x",
                                (int) c
                            )
                        );

                    } else {
                        result.append(c);
                    }
            }
        }

        return result.append('"').toString();
    }

    static String value(Object v) {

        if (v == null) return "null";

        if (v instanceof String s) {
            return s.substring(
                0, Math.min(200, s.length())
            );
        }

        if (
            v instanceof Integer ||
            v instanceof Long ||
            v instanceof Double ||
            v instanceof Float ||
            v instanceof Boolean ||
            v instanceof Character ||
            v instanceof Byte ||
            v instanceof Short
        ) {
            return String.valueOf(v);
        }

        if (v.getClass().isArray()) {

            int length =
                java.lang.reflect.Array.getLength(v);

            StringBuilder s =
                new StringBuilder("[");

            for (
                int i = 0;
                i < Math.min(length, 20);
                i++
            ) {

                if (i > 0) s.append(", ");

                Object item =
                    java.lang.reflect.Array.get(v, i);

                if (
                    item == null ||
                    item instanceof String ||
                    item instanceof Number ||
                    item instanceof Boolean ||
                    item instanceof Character
                ) {

                    String text = String.valueOf(item);

                    s.append(
                        text.substring(
                            0, Math.min(50, text.length())
                        )
                    );

                } else {
                    s.append("[object]");
                }

                if (s.length() >= 190) break;
            }

            if (length > 20) s.append(", ...");

            s.append("]");

            return s.substring(
                0, Math.min(200, s.length())
            );
        }

        return "[object]";
    }

    static void record(
        int line,
        String... pairs
    ) {

        if (steps >= MAX_STEPS) {
            throw new IllegalStateException(
                "Maximum execution steps exceeded."
            );
        }

        steps++;

        if (steps > 1) trace.append(',');

        trace.append("{\"stepNumber\":")
            .append(steps)
            .append(",\"lineNumber\":")
            .append(line)
            .append(",\"event\":\"line\"")
            .append(",\"variables\":{");

        for (
            int i = 0;
            i + 1 < pairs.length && i < 100;
            i += 2
        ) {

            if (i > 0) trace.append(',');

            trace.append(q(pairs[i]))
                .append(':')
                .append(q(pairs[i + 1]));
        }

        trace.append("},\"output\":")
            .append(q(buffer.toString()))
            .append(
                ",\"explanation\":\"Statement executed\"}"
            );
    }
}

public class TraceEntry {

    public static String runTest() {

        java.io.PrintStream oldOut = System.out;
        java.io.PrintStream oldErr = System.err;

        java.io.PrintStream capture =
            new java.io.PrintStream(__CV.buffer);

        System.setOut(capture);
        System.setErr(capture);

        try {

            Main.main(new String[0]);

            capture.flush();

            return "{\"language\":\"java\"," +
                "\"success\":true,\"steps\":[" +
                __CV.trace +
                "],\"output\":" +
                __CV.q(__CV.buffer.toString()) +
                ",\"error\":null}";

        } catch (Throwable e) {

            String error =
                e.getClass().getSimpleName() +
                ": " + e.getMessage();

            error = error.substring(
                0, Math.min(2000, error.length())
            );

            return "{\"language\":\"java\"," +
                "\"success\":false,\"steps\":[" +
                __CV.trace +
                "],\"output\":" +
                __CV.q(__CV.buffer.toString()) +
                ",\"error\":" +
                __CV.q(error) + "}";

        } finally {

            System.setOut(oldOut);
            System.setErr(oldErr);

            capture.close();
        }
    }
}
`;

    function validateSource(code) {

        if (
            typeof code !== "string" ||
            !code.trim()
        ) {
            throw new Error(
                "Java source code cannot be empty."
            );
        }

        if (code.length > MAX_CODE_LENGTH) {
            throw new Error(
                "Java source cannot exceed 10,000 characters."
            );
        }

        return code;
    }

    async function compileSource(
        java,
        sourcePath,
        destination
    ) {

        const ToolProvider =
            await java.javax.tools.ToolProvider;

        const compiler =
            await ToolProvider.getSystemJavaCompiler();

        if (compiler == null) {
            throw new Error(
                "Java compiler is unavailable."
            );
        }

        const ByteArrayOutputStream =
            await java.java.io.ByteArrayOutputStream;

        const stdout =
            await new ByteArrayOutputStream();

        const stderr =
            await new ByteArrayOutputStream();

        const exitCode = Number(
            await compiler.run(
                null,
                stdout,
                stderr,
                [
                    "-proc:none",
                    "-d",
                    destination,
                    sourcePath
                ]
            )
        );

        return {
            exitCode,

            stdout: String(
                await stdout.toString()
            ),

            stderr: String(
                await stderr.toString()
            )
        };
    }

    async function execute(
        java,
        code,
        onStatus = () => {}
    ) {

        const source = validateSource(code);

        let loader = null;

        try {

            const File =
                await java.java.io.File;

            const URLClassLoader =
                await java.java.net.URLClassLoader;

            const destination =
                "/files/codeverse-java-" +
                Date.now();

            const dir =
                await new File(destination);

            await dir.mkdirs();

            onStatus("Preparing Java source...");

            cheerpOSAddStringFile(
                "/str/Main.java",
                source
            );

            cheerpOSAddStringFile(
                "/str/AutoProbe.java",
                INSTRUMENTER
            );

            onStatus("Preparing Java tracing engine...");

            let compilation =
                await compileSource(
                    java,
                    "/str/AutoProbe.java",
                    destination
                );

            if (compilation.exitCode !== 0) {

                throw new Error(
                    "Java tracing engine compilation failed."
                );
            }

            loader =
                await URLClassLoader.newInstance([
                    await (
                        await dir.toURI()
                    ).toURL()
                ]);

            async function invoke(
                className,
                methodName
            ) {

                const cls =
                    await loader.loadClass(className);

                const method =
                    await cls.getMethod(
                        methodName,
                        []
                    );

                const result =
                    await method.invoke(null, []);

                if (result == null) {
                    throw new Error(
                        "Java engine returned an empty result."
                    );
                }

                return String(result);
            }

            onStatus("Analyzing Java source...");

            const instrumented =
                await invoke(
                    "AutoProbe",
                    "instrument"
                );

            const program =
                instrumented.replace(
                    /\bpublic\s+class\s+Main\b/,
                    "class Main"
                ) +
                "\n" +
                TRACE_RUNTIME;

            cheerpOSAddStringFile(
                "/str/TraceEntry.java",
                program
            );

            onStatus("Compiling Java code...");

            compilation =
                await compileSource(
                    java,
                    "/str/TraceEntry.java",
                    destination
                );

            if (compilation.exitCode !== 0) {

                return {
                    language: "java",
                    success: false,
                    steps: [],
                    output: "",
                    error: (
                        compilation.stderr ||
                        "Java compilation failed."
                    ).slice(0, 2000)
                };
            }

            onStatus("Executing Java code...");

            const rawResult =
                await invoke(
                    "TraceEntry",
                    "runTest"
                );

            const result = JSON.parse(rawResult);

            if (
                result.language !== "java" ||
                typeof result.success !== "boolean" ||
                !Array.isArray(result.steps) ||
                result.steps.length > 500 ||
                typeof result.output !== "string" ||
                result.output.length > 10000
            ) {

                throw new Error(
                    "Invalid Java execution result."
                );
            }

            return result;

        } finally {

            if (loader) {
                await loader.close();
            }
        }
    }

    return {
        execute
    };

})();





