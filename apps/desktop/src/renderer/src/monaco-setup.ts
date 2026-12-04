import * as monaco from "monaco-editor";
import editorWorker from "monaco-editor/editor/editor.worker?worker";
import cssWorker from "monaco-editor/language/css/css.worker?worker";
import htmlWorker from "monaco-editor/language/html/html.worker?worker";
import jsonWorker from "monaco-editor/language/json/json.worker?worker";
import tsWorker from "monaco-editor/language/typescript/ts.worker?worker";

let initialized = false;

/** Configure Monaco Web Workers, VS Code Dark Modern theme, and TS/JS language defaults once. */
export function ensureMonacoSetup(): typeof monaco {
  if (!initialized) {
    self.MonacoEnvironment = {
      getWorker(_workerId: string, label: string): Worker {
        if (label === "json") return new jsonWorker();
        if (label === "css" || label === "scss" || label === "less") return new cssWorker();
        if (label === "html" || label === "handlebars" || label === "razor") {
          return new htmlWorker();
        }
        if (label === "typescript" || label === "javascript") return new tsWorker();
        return new editorWorker();
      },
    };

    monaco.editor.defineTheme("picode-dark", {
      base: "vs-dark",
      inherit: true,
      rules: [],
      colors: {
        "editor.background": "#1f1f1f",
        "editorGutter.background": "#1f1f1f",
        "editorLineNumber.foreground": "#6e7681",
        "editorLineNumber.activeForeground": "#cccccc",
        "editorWidget.background": "#252526",
        "editorWidget.border": "#3c3c3c",
      },
    });

    monaco.editor.defineTheme("picode-light", {
      base: "vs",
      inherit: true,
      rules: [],
      colors: {
        "editor.background": "#ffffff",
        "editorGutter.background": "#ffffff",
        "editorLineNumber.foreground": "#6e7681",
        "editorLineNumber.activeForeground": "#1e1e1e",
        "editorWidget.background": "#f8f8f8",
        "editorWidget.border": "#cecece",
      },
    });

    const sharedCompilerOptions: monaco.typescript.CompilerOptions = {
      target: monaco.typescript.ScriptTarget.ESNext,
      module: monaco.typescript.ModuleKind.ESNext,
      moduleResolution: monaco.typescript.ModuleResolutionKind.NodeJs,
      jsx: monaco.typescript.JsxEmit.ReactJSX,
      allowNonTsExtensions: true,
      allowJs: true,
      esModuleInterop: true,
      strict: true,
      noEmit: true,
    };

    monaco.typescript.typescriptDefaults.setCompilerOptions(sharedCompilerOptions);
    monaco.typescript.javascriptDefaults.setCompilerOptions(sharedCompilerOptions);
    monaco.typescript.typescriptDefaults.setEagerModelSync(true);
    monaco.typescript.javascriptDefaults.setEagerModelSync(true);

    // Project semantic diagnostics come from @picode/lsp-manager, and completion/hover/definition
    // come from the real typescript-language-server LSP providers (Slice 2.3).
    monaco.typescript.typescriptDefaults.setDiagnosticsOptions({
      noSemanticValidation: true,
      noSyntaxValidation: false,
    });
    monaco.typescript.javascriptDefaults.setDiagnosticsOptions({
      noSemanticValidation: true,
      noSyntaxValidation: false,
    });
    monaco.typescript.typescriptDefaults.setModeConfiguration({
      ...monaco.typescript.typescriptDefaults.modeConfiguration,
      completionItems: false,
      hovers: false,
      definitions: false,
    });
    monaco.typescript.javascriptDefaults.setModeConfiguration({
      ...monaco.typescript.javascriptDefaults.modeConfiguration,
      completionItems: false,
      hovers: false,
      definitions: false,
    });

    initialized = true;
  }
  return monaco;
}
