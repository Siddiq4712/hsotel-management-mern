import { act, fireEvent, render, screen } from '@testing-library/react';
import { expect, test, vi } from 'vitest';
import { CampusCheck } from './CampusPresence';

test('student verification starts silent rechecks and releases the watch on close',async()=>{
  vi.useFakeTimers();
  const geo={
    getCurrentPosition:done=>done({timestamp:Date.now(),coords:{latitude:9,longitude:77,accuracy:10}}),
    watchPosition:vi.fn(()=>19),clearWatch:vi.fn(),
  };
  vi.stubGlobal('navigator',{...navigator,geolocation:geo});
  const campus=vi.fn(async()=>({session:'device',region:{latitude:9,longitude:77,radius:200}}));
  try{
    const {unmount}=render(<CampusCheck row={{id:2,campus:{state:'unknown'},interval:30}}
      client={{campus}} reload={async()=>{}}/>);
    await act(async()=>fireEvent.click(screen.getByText(/Confirm I’m inside campus/)));
    expect(campus).toHaveBeenCalledTimes(1);
    await act(async()=>vi.advanceTimersByTimeAsync(1800000));
    expect(campus).toHaveBeenNthCalledWith(2,2,{session:'device',probe:true});
    expect(campus).toHaveBeenNthCalledWith(3,2,expect.objectContaining({accuracy:10,session:'device'}));
    unmount();
    expect(geo.clearWatch).toHaveBeenCalledWith(19);
  }finally{vi.useRealTimers();vi.unstubAllGlobals();}
});
