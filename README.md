
# CODEVERSE Java Worker

Dedicated browser-based Java execution infrastructure
for the CODEVERSE programming learning platform.

## Overview

This project provides a separate runtime origin for
Java compilation, execution and variable tracing.

It is designed to integrate with the existing
CODEVERSE Code Time Machine and Code Playground.

## Technologies

- Java 21
- CheerpJ
- JavaScript
- HTML5
- Java Compiler API
- Java AST
- Vercel

## Current Features

- Browser-based Java runtime initialization
- Java compiler availability verification
- Fixed Java execution compatibility testing
- Cross-origin message validation
- Parent DOM isolation testing
- Runtime status and error reporting

## Project Structure

    codeverse-java-worker/
    ├── public/
    │   ├── index.html
    │   ├── runtime.html
    │   └── runtime.js
    ├── vercel.json
    ├── .gitignore
    └── README.md

## Development Status

Version: 0.1.0-alpha

Public Java code execution is currently disabled.

Runtime compatibility, security isolation, resource
limits and licensing requirements must be verified
before public execution is enabled.

## Related Repositories

- codeverse-frontend
- codeverse-backend
- codeverse-python-worker
- codeverse-flutter-worker

## Attribution

Java runtime technology provided by CheerpJ,
developed by Leaning Technologies.

https://cheerpj.com/

## CODEVERSE

https://codeverse-olive-three.vercel.app/
