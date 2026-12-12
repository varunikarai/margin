/**
 * The weakest-link plant map in the panel: the pressure path the change puts
 * load on (backend/core/plantMap.ts), drawn as an SVG picture, one plain line
 * under it, and a button per node that shows the inputs that node rests on,
 * with their sources, as "show the maths" lists them. Nothing is computed here.
 */
import React, { useState } from "react";
import { Box, Button, Image, Inline, Stack, Strong, Text, Tooltip, xcss } from "@forge/react";
import { InputRow } from "./parts";
import { type PlantMap, nodeSummary, plantMapSvg } from "./plantMapSvg";

const FROM: Record<string, string> = {
  C2: "as C2 (pump shutoff pressure) read them",
  C5: "as C5 (relief basis) read them",
  C6: "as C6 (trapped-liquid thermal expansion) read them",
  register: "from the equipment register: no check read this item for this change",
};

export const PlantMapView = ({ map, compact }: { map: PlantMap; compact: boolean }) => {
  const [open, setOpen] = useState<string | null>(null);
  const pic = plantMapSvg(map, { compact });
  const node = map.nodes.find((n) => n.tag === open);
  return (
    <Stack space="space.100">
      <Text>
        <Strong>{map.title}</Strong>
      </Text>
      <Box xcss={xcss({ maxWidth: `${pic.width}px`, width: "100%" })}>
        <Image src={pic.dataUri} alt={pic.alt} width="100%" />
      </Box>
      <Text>{map.line}</Text>
      <Inline space="space.100" alignBlock="center" shouldWrap>
        <Text>Inputs for</Text>
        {map.nodes.map((n) => (
          <Tooltip key={n.tag} content={nodeSummary(n)}>
            <Button spacing="compact" appearance={open === n.tag ? "primary" : "default"} onClick={() => setOpen(open === n.tag ? null : n.tag)}>
              {n.tag}
            </Button>
          </Tooltip>
        ))}
      </Inline>
      {node ? (
        <Stack space="space.050">
          <Text>
            <Strong>{nodeSummary(node)}</Strong>
          </Text>
          <Text>{`Inputs ${FROM[node.from] ?? `as ${node.from} read them`}:`}</Text>
          {node.inputs.length ? node.inputs.map((v) => <InputRow key={v.name} v={v} />) : <Text>No value on record for this item.</Text>}
        </Stack>
      ) : null}
    </Stack>
  );
};
