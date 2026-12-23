import getSamplesPeak from '@helpers/voiceRecorder/samplesPeak';

const BUFFER_LENGTH = 2048;

function connectSilentSink(context: BaseAudioContext, node: AudioNode) {
  const sink = context.createGain();
  sink.gain.value = 0;
  node.connect(sink);
  sink.connect(context.destination);
  return sink;
}

export default class LiveWaveformAnalyser {
  private sourceNode: AudioNode;
  private scriptProcessor: ScriptProcessorNode;
  private silentSink: GainNode;
  private finished = false;
  private paused = false;

  public onpeak: (peak: number) => void = () => {};

  constructor(sourceNode?: AudioNode) {
    if(!sourceNode) return;

    this.sourceNode = sourceNode;
    const ctx = sourceNode.context;
    this.scriptProcessor = ctx.createScriptProcessor(BUFFER_LENGTH, 1, 1);
    this.scriptProcessor.onaudioprocess = this.onAudioProcess;
    sourceNode.connect(this.scriptProcessor);
    this.silentSink = connectSilentSink(ctx, this.scriptProcessor);
  }

  public setPaused(paused: boolean) {
    this.paused = paused;
  }

  public feed(samples: Float32Array) {
    if(this.finished || this.paused) return;
    this.emitPeak(samples);
  }

  private onAudioProcess = (e: AudioProcessingEvent) => {
    if(this.finished || this.paused) return;
    this.emitPeak(e.inputBuffer.getChannelData(0));
  };

  private emitPeak(channel: Float32Array) {
    this.onpeak(getSamplesPeak(channel));
  }

  public destroy() {
    if(this.finished) return;
    this.finished = true;
    try {
      this.sourceNode?.disconnect(this.scriptProcessor);
    } catch(e) {}
    try {
      this.scriptProcessor?.disconnect();
      this.silentSink?.disconnect();
    } catch(e) {}
    if(this.scriptProcessor) this.scriptProcessor.onaudioprocess = null;
  }
}
