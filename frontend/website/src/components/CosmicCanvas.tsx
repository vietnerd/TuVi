/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useRef, useEffect } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Stars } from '@react-three/drei';
import { EffectComposer, Bloom } from '@react-three/postprocessing';
import * as THREE from 'three';
import { useGameStore } from '../store/useGameStore';
import { Particles } from './Particles';
import { ForceFields } from './ForceFields';

function SceneInteraction({ mousePosRef }: { mousePosRef: React.MutableRefObject<THREE.Vector3 | null> }) {
  const addForce = useGameStore((state) => state.addForce);
  const addBurst = useGameStore((state) => state.addBurst);
  const activeTool = useGameStore((state) => state.activeTool);
  const tickForceFields = useGameStore((state) => state.tickForceFields);
  const { camera, gl } = useThree();

  useFrame(() => { tickForceFields(); });

  useEffect(() => {
    const plane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
    const raycaster = new THREE.Raycaster();
    const mouse = new THREE.Vector2();

    const getInteractionPos = (clientX: number, clientY: number) => {
      const rect = gl.domElement.getBoundingClientRect();
      mouse.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      mouse.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(mouse, camera);
      const target = new THREE.Vector3();
      raycaster.ray.intersectPlane(plane, target);
      mousePosRef.current = target;
      return target;
    };

    const handlePointerDown = (e: PointerEvent) => {
      if (e.button === 0 || e.pointerType === 'touch') {
        const pos = getInteractionPos(e.clientX, e.clientY);
        const tool = e.shiftKey ? 'repulsor' : activeTool;
        if (tool === 'attractor') {
          addForce({ x: pos.x, y: pos.y, z: pos.z }, 'attractor');
          addBurst({ x: pos.x, y: pos.y, z: pos.z }, undefined, 300);
        } else if (tool === 'repulsor') {
          addForce({ x: pos.x, y: pos.y, z: pos.z }, 'repulsor');
          addBurst({ x: pos.x, y: pos.y, z: pos.z }, undefined, 300);
        } else {
          addBurst({ x: pos.x, y: pos.y, z: pos.z }, undefined, 700);
        }
      }
    };

    const handleContextMenu = (e: Event) => e.preventDefault();
    window.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('contextmenu', handleContextMenu);
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('contextmenu', handleContextMenu);
    };
  }, [camera, gl, addForce, addBurst, activeTool, mousePosRef]);

  return null;
}

function RotatingStars() {
  const groupRef = useRef<THREE.Group>(null);
  useFrame((_, delta) => {
    if (groupRef.current) {
      groupRef.current.rotation.y += delta * 0.012;
      groupRef.current.rotation.x += delta * 0.006;
    }
  });
  return (
    <group ref={groupRef}>
      <Stars radius={100} depth={50} count={6000} factor={4} saturation={0.5} fade speed={1.2} />
    </group>
  );
}

export function CosmicCanvas() {
  const mousePosRef = useRef<THREE.Vector3 | null>(null);
  return (
    <div className="w-full h-full absolute inset-0" style={{ background: '#020208' }}>
      <Canvas camera={{ position: [0, 0, 20], fov: 60 }}>
        <color attach="background" args={['#020208']} />
        <ambientLight intensity={0.4} />
        <RotatingStars />
        <Particles mousePosRef={mousePosRef} />
        <ForceFields />
        <SceneInteraction mousePosRef={mousePosRef} />
        <EffectComposer>
          <Bloom luminanceThreshold={0.15} mipmapBlur intensity={1.8} />
        </EffectComposer>
      </Canvas>
    </div>
  );
}
