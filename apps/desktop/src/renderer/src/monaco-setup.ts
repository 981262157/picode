import * as monaco from "monaco-editor";
import editorWorker from "monaco-editor/editor/editor.worker?worker";
import cssWorker from "monaco-editor/language/css/css.worker?worker";
import htmlWorker from "monaco-editor/language/html/html.worker?worker";
import jsonWorker from "monaco-editor/language/json/json.worker?worker";
import tsWorker from "monaco-editor/language/typescript/ts.worker?worker";

let initialized = false;

/** Configure Monaco Web Workers and TS/JS language service defaults once per renderer. */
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

    initialized = true;
  }
  return monaco;
}
