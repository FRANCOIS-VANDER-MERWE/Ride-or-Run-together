import React from 'react';
import { Text, View } from 'react-native';

/**
 * Shown instead of the app when required values are missing from
 * the environment. A missing .env used to surface as a blank or
 * half-dead app (Supabase calls throwing inside screens); now it
 * stops at the door with the fix written out.
 */
export default function EnvSetupScreen({ missing }: { missing: string[] }) {
  return (
    <View className="flex-1 items-center justify-center bg-ink px-6">
      <Text className="text-center text-lg font-semibold text-neutral-50">
        PACELOCK needs its .env file
      </Text>
      <Text className="mt-3 text-center text-sm leading-5 text-neutral-400">
        These values were not found in the app&apos;s environment:
      </Text>
      <View className="mt-3 gap-1">
        {missing.map((name) => (
          <Text key={name} className="text-center font-mono text-sm text-emerald-300">
            {name}
          </Text>
        ))}
      </View>
      <Text className="mt-5 text-center text-sm leading-5 text-neutral-400">
        In the project folder, copy .env.example to a new file named exactly{' '}
        <Text className="font-mono text-neutral-200">.env</Text> (not
        .env.local), fill in the values, then stop Metro and start it again.
        Environment values are baked in when the bundle is built, so a
        restart is what picks the file up.
      </Text>
    </View>
  );
}
