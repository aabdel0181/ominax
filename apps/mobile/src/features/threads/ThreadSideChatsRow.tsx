import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { T3_LEARN_PRODUCT_NAME } from "@t3tools/shared/t3LearnIdentity";
import { T, useGT, Var } from "gt-react-native";
import { Pressable, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { cn } from "../../lib/cn";

/**
 * The thread's side chats, started on web or desktop, are not supported in T3 Learn mobile yet.
 */
export function ThreadSideChatsRow(props: {
  readonly sideChats: ReadonlyArray<EnvironmentThreadShell>;
  readonly onClose?: () => void;
}) {
  const gt = useGT();
  if (props.sideChats.length === 0) return null;
  return (
    <View
      className={cn(
        "flex-row items-center gap-2 bg-thread-canvas",
        props.onClose ? "pl-1" : "py-2 pl-4",
      )}
    >
      {props.onClose ? (
        <Pressable
          accessibilityLabel={gt`Close`}
          accessibilityRole="button"
          className="size-10 items-center justify-center active:opacity-70"
          onPress={props.onClose}
        >
          <SymbolView name="xmark" size={12} tintColorClassName="accent-foreground-muted" />
        </Pressable>
      ) : null}
      <SymbolView
        name="bubble.left.and.bubble.right"
        size={12}
        tintColorClassName="accent-foreground-muted"
      />
      <Text className="text-xs text-foreground-muted">
        <T>
          Side chats not supported in <Var>{T3_LEARN_PRODUCT_NAME}</Var> mobile yet
        </T>
      </Text>
    </View>
  );
}
