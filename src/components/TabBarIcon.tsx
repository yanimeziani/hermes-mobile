import React from 'react';
import { View } from 'react-native';
import Svg, { Circle, Path } from 'react-native-svg';

type TabIconName = 'sessions' | 'approvals' | 'jobs' | 'daily' | 'skills' | 'settings';

interface TabBarIconProps {
  name: TabIconName;
  color: string;
  focused: boolean;
  size?: number;
}

export function TabBarIcon({ name, color, focused, size = 22 }: TabBarIconProps) {
  return (
    <View
      style={{
        width: 46,
        height: 32,
        borderRadius: 16,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: 'transparent',
      }}>
      <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
        <IconPath name={name} color={color} focused={focused} />
      </Svg>
    </View>
  );
}

function IconPath({ name, color, focused }: { name: TabIconName; color: string; focused: boolean }) {
  const strokeWidth = focused ? 2.35 : 2;
  const stroke = {
    stroke: color,
    strokeWidth,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
  };

  switch (name) {
    case 'sessions':
      return (
        <>
          <Path
            d="M5.2 7.2C5.2 5.4 6.7 4 8.5 4h5.8c1.8 0 3.3 1.4 3.3 3.2v3.4c0 1.8-1.5 3.2-3.3 3.2h-3.4l-3.9 3v-3H8.5c-1.8 0-3.3-1.4-3.3-3.2V7.2Z"
            fill={focused ? color : 'none'}
            fillOpacity={focused ? 0.18 : 0}
            {...stroke}
          />
          <Path d="M8.5 8.2h5.9M8.5 11h3.2" {...stroke} />
        </>
      );
    case 'jobs':
      return (
        <>
          <Circle cx="12" cy="12" r="7.2" fill={focused ? color : 'none'} fillOpacity={focused ? 0.14 : 0} {...stroke} />
          <Path d="M12 7.8v4.4l3 1.8" {...stroke} />
        </>
      );
    case 'approvals':
      return (
        <>
          <Path
            d="M12 3.8 18.2 6v5.1c0 3.9-2.4 7-6.2 9.1-3.8-2.1-6.2-5.2-6.2-9.1V6L12 3.8Z"
            fill={focused ? color : 'none'}
            fillOpacity={focused ? 0.14 : 0}
            {...stroke}
          />
          <Path d="m9 12.2 2 2 4-4.6" {...stroke} />
        </>
      );
    case 'daily':
      return (
        <>
          <Path
            d="M4.2 14.2c.8 1.9 2.8 3.3 5.1 3.3h5.4c2.3 0 4.3-1.4 5.1-3.3"
            fill={focused ? color : 'none'}
            fillOpacity={focused ? 0.12 : 0}
            {...stroke}
          />
          <Path d="M6.4 12.8V11M9.2 14.8V8.9M12 15.8V7.8M14.8 14.8V8.9M17.6 12.8V11" {...stroke} />
          <Path d="M7.1 5.4h9.8" {...stroke} />
        </>
      );
    case 'skills':
      return (
        <>
          <Path
            d="M12 3.8l1.9 5 5.1 1.9-5.1 1.9-1.9 5-1.9-5L5 10.7l5.1-1.9L12 3.8Z"
            fill={focused ? color : 'none'}
            fillOpacity={focused ? 0.16 : 0}
            {...stroke}
          />
          <Path d="M5.2 4.7l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7.7-1.8ZM18.6 15.1l.5 1.3 1.3.5-1.3.5-.5 1.3-.5-1.3-1.3-.5 1.3-.5.5-1.3Z" {...stroke} />
        </>
      );
    case 'settings':
      return (
        <>
          <Path
            d="M10.1 4.2h3.8l.7 2.1c.5.2 1 .5 1.4.8l2.2-.5 1.9 3.3-1.5 1.6v1.1l1.5 1.6-1.9 3.3-2.2-.5c-.4.3-.9.6-1.4.8l-.7 2.1h-3.8l-.7-2.1c-.5-.2-1-.5-1.4-.8l-2.2.5-1.9-3.3 1.5-1.6v-1.1L3.9 9.9l1.9-3.3 2.2.5c.4-.3.9-.6 1.4-.8l.7-2.1Z"
            fill={focused ? color : 'none'}
            fillOpacity={focused ? 0.12 : 0}
            {...stroke}
          />
          <Circle cx="12" cy="12" r="2.7" {...stroke} />
        </>
      );
  }
}
