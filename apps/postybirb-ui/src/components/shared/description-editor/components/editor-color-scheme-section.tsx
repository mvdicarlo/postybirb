import { MantineProvider, useMantineTheme } from "@mantine/core";
import { useId } from "react";
import { useDescriptionEditorColorScheme } from "../../../../stores/ui/appearance-store";
import './editor-color-scheme-section.css';


export function EditorColorSchemeSection({ children }: { children: React.ReactNode }) {
 const id = useId().replace(/:/g, '');
  const selector = `#${id}`;
  const theme = useMantineTheme()
  const colorScheme = useDescriptionEditorColorScheme()

  return (
    <div id={id} className="editor-color-scheme-section">
      <MantineProvider
        theme={theme}
        cssVariablesSelector={selector}
        getRootElement={() => document.querySelector<HTMLElement>(selector) ?? undefined}
        forceColorScheme={colorScheme}
      >
        {children}
      </MantineProvider>
    </div>
  );
}